import type {
  CompatibilityMode,
  DeadLetterRecord,
  DriftPolicy,
  FirmwareScenarioId,
  PartitionState,
  PipelineAlert,
  PipelineSnapshot,
  ProcessedEventTrace,
  RawQueueEvent,
  SchemaFieldDef,
  ThroughputPoint,
} from '../../shared/pipelineTypes.ts';
import { SchemaRegistry } from './schemaRegistry.ts';
import { transformPayload } from './transformer.ts';
import { WarehouseSink } from './warehouseSink.ts';

const TOPIC = 'iot.telemetry.raw';
const PARTITION_COUNT = 4;

const DEVICE_IDS = [
  'iot-turbine-01',
  'iot-chiller-02',
  'iot-pump-03',
  'iot-hvac-04',
  'iot-solar-05',
];

function hashPartition(key: string, numPartitions: number): number {
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return hash % numPartitions;
}

function randRange(min: number, max: number, decimals = 1): number {
  const val = min + Math.random() * (max - min);
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

function pickRandom<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

export class PipelineEngine {
  private registry = new SchemaRegistry();
  private sink = new WarehouseSink();

  private partitions: PartitionState[] = [];
  private partitionQueues: RawQueueEvent[][] = [];
  private queueTail: RawQueueEvent[] = [];
  private recentTraces: ProcessedEventTrace[] = [];
  private dlqRecords: DeadLetterRecord[] = [];
  private alerts: PipelineAlert[] = [];
  private throughputHistory: ThroughputPoint[] = [];

  private consumerRunning = true;
  private producerRatePerSec = 2;
  private activeScenario: FirmwareScenarioId = 'MIXED_FLEET';

  private totalProduced = 0;
  private totalConsumed = 0;
  private totalDlq = 0;
  private totalSchemaEvolutions = 0;
  private totalDriftEvents = 0;
  private eventSeq = 0;
  private dlqSeq = 0;
  private alertSeq = 0;

  // Per-second throughput bucket counters
  private secIngested = 0;
  private secEvolved = 0;
  private secDlq = 0;

  private listeners = new Set<(snapshot: PipelineSnapshot) => void>();
  private producerTimer: ReturnType<typeof setInterval> | null = null;
  private consumerTimer: ReturnType<typeof setInterval> | null = null;
  private metricsTimer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    this.reset();
    this.startLoops();
  }

  reset(): void {
    this.registry.reset();
    this.sink.reset();

    this.partitions = Array.from({ length: PARTITION_COUNT }, (_, idx) => ({
      partitionId: idx,
      topic: TOPIC,
      highWatermark: 0,
      committedOffset: 0,
      lag: 0,
      lastMessageAt: null,
      messagesTotal: 0,
    }));
    this.partitionQueues = Array.from({ length: PARTITION_COUNT }, () => []);
    this.queueTail = [];
    this.recentTraces = [];
    this.dlqRecords = [];
    this.alerts = [];
    this.throughputHistory = [];

    this.consumerRunning = true;
    this.producerRatePerSec = 2;
    this.activeScenario = 'MIXED_FLEET';

    this.totalProduced = 0;
    this.totalConsumed = 0;
    this.totalDlq = 0;
    this.totalSchemaEvolutions = 0;
    this.totalDriftEvents = 0;
    this.eventSeq = 0;
    this.dlqSeq = 0;
    this.alertSeq = 0;
    this.secIngested = 0;
    this.secEvolved = 0;
    this.secDlq = 0;

    this.seedInitialState();
    this.broadcast();
  }

  private seedInitialState(): void {
    // Seed 9 baseline events + 2 additive v2 rollout events + 1 DQ edge anomaly so all views have rich initial state
    for (let i = 0; i < 8; i++) {
      const evt = this.produceScenarioEvent('STEADY_V1');
      this.consumeOneFromPartition(evt.partition);
    }
    for (let i = 0; i < 2; i++) {
      const evt = this.produceScenarioEvent('ROLLOUT_V2_ADDITIVE');
      this.consumeOneFromPartition(evt.partition);
    }
    const anomaly = this.produceCustomEvent({
      device_id: 'iot-pump-03',
      timestamp: new Date().toISOString(),
      firmware_version: 'fw-2.2.4-beta',
      temperature_c: 312.8,
      humidity_pct: 48.2,
      battery_pct: 79,
      status: 'OVERHEAT_FAULT',
    }, 'fw-2.2.4-beta');
    this.consumeOneFromPartition(anomaly.partition);

    // Seed throughput history baseline (last 20 points)
    const now = Date.now();
    for (let i = 19; i >= 0; i--) {
      this.throughputHistory.push({
        timestamp: new Date(now - i * 1000).toISOString(),
        ingested: i === 0 ? this.secIngested : Math.floor(Math.random() * 2) + 1,
        evolved: i === 2 ? 1 : 0,
        dlq: i === 0 ? 1 : 0,
        batchLatencyMs: this.sink.getAverageLatencyMs() || 5.2,
      });
    }
    this.secIngested = 0;
    this.secEvolved = 0;
    this.secDlq = 0;
  }

  private startLoops(): void {
    if (this.producerTimer) clearInterval(this.producerTimer);
    if (this.consumerTimer) clearInterval(this.consumerTimer);
    if (this.metricsTimer) clearInterval(this.metricsTimer);

    // Producer ticks every 500ms and emits proportional to producerRatePerSec
    let accumulator = 0;
    this.producerTimer = setInterval(() => {
      if (this.producerRatePerSec <= 0) return;
      accumulator += this.producerRatePerSec * 0.5;
      while (accumulator >= 1) {
        this.produceScenarioEvent(this.activeScenario);
        accumulator -= 1;
      }
      this.broadcast();
    }, 500);

    // Consumer polls partitions every 250ms
    this.consumerTimer = setInterval(() => {
      let changed = false;
      if (this.consumerRunning) {
        let processedInTick = 0;
        for (let p = 0; p < PARTITION_COUNT; p++) {
          while (this.partitionQueues[p].length > 0 && processedInTick < 6) {
            this.consumeOneFromPartition(p);
            processedInTick += 1;
            changed = true;
          }
        }
      }
      const intervalCommit = this.sink.checkIntervalFlush();
      if (intervalCommit) {
        changed = true;
      }
      if (changed) {
        this.broadcast();
      }
    }, 250);

    // 1-second metrics rollup & lag alerting
    this.metricsTimer = setInterval(() => {
      const point: ThroughputPoint = {
        timestamp: new Date().toISOString(),
        ingested: this.secIngested,
        evolved: this.secEvolved,
        dlq: this.secDlq,
        batchLatencyMs: this.sink.getAverageLatencyMs() || 4.8,
      };
      this.throughputHistory = [...this.throughputHistory.slice(-39), point];
      this.secIngested = 0;
      this.secEvolved = 0;
      this.secDlq = 0;

      const totalLag = this.getTotalLag();
      if (totalLag >= 15) {
        const recentLagAlert = this.alerts.find(
          (a) =>
            a.category === 'CONSUMER_LAG' &&
            !a.acknowledged &&
            Date.now() - new Date(a.createdAt).getTime() < 15000,
        );
        if (!recentLagAlert) {
          this.pushAlert({
            severity: 'WARN',
            category: 'CONSUMER_LAG',
            title: 'Consumer Group Lag Elevated',
            summary: `Consumer group telemetry-ingestor-cg is lagging by ${totalLag} messages across ${PARTITION_COUNT} partitions.`,
          });
        }
      }

      this.broadcast();
    }, 1000);
  }

  subscribe(listener: (snapshot: PipelineSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private broadcast(): void {
    if (this.listeners.size === 0) return;
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private buildPayloadForScenario(scenario: FirmwareScenarioId): {
    deviceId: string;
    profile: string;
    payload: Record<string, unknown>;
  } {
    const deviceId = pickRandom(DEVICE_IDS);
    let chosen = scenario;
    if (scenario === 'MIXED_FLEET') {
      const r = Math.random();
      if (r < 0.56) chosen = 'STEADY_V1';
      else if (r < 0.78) chosen = 'ROLLOUT_V2_ADDITIVE';
      else if (r < 0.90) chosen = 'DRIFT_V2_TYPE_UNIT';
      else if (r < 0.96) chosen = 'DRIFT_V3_NESTED_RENAME';
      else chosen = 'BREAKING_MALFORMED';
    }

    switch (chosen) {
      case 'STEADY_V1':
        return {
          deviceId,
          profile: 'fw-1.4.2 (baseline)',
          payload: {
            device_id: deviceId,
            timestamp: new Date().toISOString(),
            firmware_version: 'fw-1.4.2',
            temperature_c: randRange(18, 42, 1),
            humidity_pct: randRange(35, 70, 1),
            battery_pct: Math.round(randRange(55, 100, 0)),
            status: 'NOMINAL',
          },
        };

      case 'ROLLOUT_V2_ADDITIVE':
        return {
          deviceId,
          profile: 'fw-2.1.0 (additive)',
          payload: {
            device_id: deviceId,
            timestamp: new Date().toISOString(),
            firmware_version: 'fw-2.1.0',
            temperature_c: randRange(21, 52, 2),
            humidity_pct: randRange(30, 65, 1),
            battery_pct: Math.round(randRange(45, 98, 0)),
            vibration_mm_s: randRange(0.4, 4.8, 2),
            pressure_kpa: randRange(98.2, 103.5, 2),
            status: 'NOMINAL',
          },
        };

      case 'DRIFT_V2_TYPE_UNIT':
        return {
          deviceId,
          profile: 'fw-2.2.4 (type/unit drift)',
          payload: {
            device_id: deviceId,
            ts: Math.floor(Date.now() / 1000),
            fw_ver: 'fw-2.2.4',
            temp_f: randRange(68, 104, 1),
            humidity: String(randRange(38, 62, 1)),
            battery: String(Math.round(randRange(50, 95, 0))),
            unit: 'F',
            state: 'active',
          },
        };

      case 'DRIFT_V3_NESTED_RENAME':
        return {
          deviceId,
          profile: 'fw-3.0.0 (nested/renamed)',
          payload: {
            devId: deviceId,
            recorded_at: new Date().toISOString(),
            firmware_version: 'fw-3.0.0',
            metrics: {
              temperatureCelsius: randRange(22, 46, 2),
              hum_pct: randRange(40, 68, 1),
              vibration: randRange(0.7, 3.6, 2),
              pressure_kpa: randRange(99.5, 102.4, 2),
            },
            batt_level: Math.round(randRange(60, 99, 0)),
            telemetry_mode: 'high_freq',
            status: 'NOMINAL',
          },
        };

      case 'BREAKING_MALFORMED': {
        const mode = Math.floor(Math.random() * 3);
        if (mode === 0) {
          return {
            deviceId,
            profile: 'fw-2.9.9-rc (bad type)',
            payload: {
              device_id: deviceId,
              timestamp: new Date().toISOString(),
              firmware_version: 'fw-2.9.9-rc',
              temperature_c: 'ERR_THERMISTOR_OPEN',
              humidity_pct: 52.1,
              battery_pct: 81,
              status: 'FAULT',
            },
          };
        }
        if (mode === 1) {
          return {
            deviceId,
            profile: 'fw-2.9.9-rc (out-of-range)',
            payload: {
              device_id: deviceId,
              timestamp: new Date().toISOString(),
              firmware_version: 'fw-2.9.9-rc',
              temperature_c: 389.4,
              humidity_pct: 142.0,
              battery_pct: 88,
              status: 'SENSOR_SPIKE',
            },
          };
        }
        return {
          deviceId,
          profile: 'fw-2.9.9-rc (missing key)',
          payload: {
            timestamp: new Date().toISOString(),
            firmware_version: 'fw-2.9.9-rc',
            temperature_c: 29.4,
            status: 'UNIDENTIFIED',
          },
        };
      }
      default:
        return {
          deviceId,
          profile: 'fw-1.4.2 (baseline)',
          payload: {
            device_id: deviceId,
            timestamp: new Date().toISOString(),
            firmware_version: 'fw-1.4.2',
            temperature_c: randRange(18, 42, 1),
            humidity_pct: randRange(35, 70, 1),
            battery_pct: Math.round(randRange(55, 100, 0)),
            status: 'NOMINAL',
          },
        };
    }
  }

  produceScenarioEvent(scenario: FirmwareScenarioId): RawQueueEvent {
    const { deviceId, profile, payload } = this.buildPayloadForScenario(scenario);
    return this.enqueueEvent(deviceId, payload, profile);
  }

  produceCustomEvent(payload: Record<string, unknown>, profile = 'custom-injector'): RawQueueEvent {
    const keyCandidate =
      (typeof payload.device_id === 'string' && payload.device_id) ||
      (typeof payload.deviceId === 'string' && payload.deviceId) ||
      (typeof payload.devId === 'string' && payload.devId) ||
      'custom-device';
    return this.enqueueEvent(keyCandidate, payload, profile);
  }

  private enqueueEvent(
    key: string,
    payload: Record<string, unknown>,
    firmwareProfile: string,
  ): RawQueueEvent {
    const partitionId = hashPartition(key, PARTITION_COUNT);
    const pState = this.partitions[partitionId];
    const offset = pState.highWatermark;

    this.eventSeq += 1;
    this.totalProduced += 1;

    const event: RawQueueEvent = {
      id: `evt-${String(this.eventSeq).padStart(6, '0')}`,
      topic: TOPIC,
      partition: partitionId,
      offset,
      key,
      producedAt: new Date().toISOString(),
      firmwareProfile,
      payload,
    };

    pState.highWatermark += 1;
    pState.messagesTotal += 1;
    pState.lag = pState.highWatermark - pState.committedOffset;
    pState.lastMessageAt = event.producedAt;

    this.partitionQueues[partitionId].push(event);
    this.queueTail = [event, ...this.queueTail].slice(0, 60);
    return event;
  }

  private consumeOneFromPartition(partitionId: number): void {
    const event = this.partitionQueues[partitionId].shift();
    if (!event) return;

    this.processEvent(event);

    const pState = this.partitions[partitionId];
    pState.committedOffset = event.offset + 1;
    pState.lag = Math.max(0, pState.highWatermark - pState.committedOffset);
  }

  private processEvent(event: RawQueueEvent): ProcessedEventTrace {
    this.totalConsumed += 1;

    const schemaCheck = this.registry.evaluatePayload(event.payload);
    if (schemaCheck.driftDetected) {
      this.totalDriftEvents += 1;
    }

    if (schemaCheck.action === 'AUTO_EVOLVED' && schemaCheck.newRegisteredVersion) {
      this.totalSchemaEvolutions += 1;
      this.secEvolved += 1;
      this.pushAlert({
        severity: 'INFO',
        category: 'SCHEMA_DRIFT',
        title: `Schema Auto-Evolved to ${schemaCheck.newRegisteredVersion}`,
        summary: schemaCheck.reason,
        schemaVersion: schemaCheck.newRegisteredVersion,
        fieldDiffs: schemaCheck.diffs,
      });
    } else if (schemaCheck.action === 'COERCED_WITH_EXTRA') {
      this.secEvolved += 1;
      this.pushAlert({
        severity: 'WARN',
        category: 'SCHEMA_DRIFT',
        title: `Schema Drift Coerced (${schemaCheck.matchedVersion})`,
        summary: schemaCheck.reason,
        schemaVersion: schemaCheck.matchedVersion ?? undefined,
        fieldDiffs: schemaCheck.diffs,
      });
    }

    if (!schemaCheck.compatible) {
      const dlq = this.routeToDlq(
        event,
        'SCHEMA_COMPATIBILITY',
        'SCHEMA_INCOMPATIBLE',
        schemaCheck.reason,
      );
      this.pushAlert({
        severity: 'CRITICAL',
        category: 'COMPATIBILITY_BLOCK',
        title: 'Schema Compatibility Violation Blocked',
        summary: `${event.key} (partition ${event.partition}, offset ${event.offset}): ${schemaCheck.reason}`,
        fieldDiffs: schemaCheck.diffs,
        relatedDlqId: dlq.dlqId,
      });
      const trace: ProcessedEventTrace = {
        event,
        schemaCheck,
        outcome: 'DLQ_ROUTED',
        dlqRecord: dlq,
        processedAt: new Date().toISOString(),
      };
      this.recentTraces = [trace, ...this.recentTraces].slice(0, 50);
      return trace;
    }

    const transformResult = transformPayload(event, schemaCheck);
    if (!transformResult.ok || !transformResult.record) {
      const dlq = this.routeToDlq(
        event,
        transformResult.failureCategory ?? 'DATA_QUALITY_VIOLATION',
        transformResult.errorCode ?? 'TRANSFORM_ERROR',
        transformResult.errorMessage ?? 'Payload failed transformation or quality checks.',
      );
      this.pushAlert({
        severity: 'WARN',
        category: 'DATA_QUALITY',
        title: `Data Quality Rejection: ${dlq.errorCode}`,
        summary: `${dlq.deviceId}: ${dlq.errorMessage}`,
        relatedDlqId: dlq.dlqId,
      });
      const trace: ProcessedEventTrace = {
        event,
        schemaCheck,
        outcome: 'DLQ_ROUTED',
        dlqRecord: dlq,
        processedAt: new Date().toISOString(),
      };
      this.recentTraces = [trace, ...this.recentTraces].slice(0, 50);
      return trace;
    }

    this.secIngested += 1;
    this.sink.enqueue(transformResult.record);

    const trace: ProcessedEventTrace = {
      event,
      schemaCheck,
      outcome: 'SINK_BUFFERED',
      normalized: transformResult.record,
      processedAt: new Date().toISOString(),
    };
    this.recentTraces = [trace, ...this.recentTraces].slice(0, 50);
    return trace;
  }

  private routeToDlq(
    event: RawQueueEvent,
    failureCategory: DeadLetterRecord['failureCategory'],
    errorCode: string,
    errorMessage: string,
  ): DeadLetterRecord {
    this.dlqSeq += 1;
    this.totalDlq += 1;
    this.secDlq += 1;

    const dlq: DeadLetterRecord = {
      dlqId: `dlq-${String(this.dlqSeq).padStart(5, '0')}`,
      eventId: event.id,
      failedAt: new Date().toISOString(),
      partition: event.partition,
      offset: event.offset,
      deviceId: event.key,
      failureCategory,
      errorCode,
      errorMessage,
      rawPayload: event.payload,
      inferredFields: this.registry.inferSchemaFromPayload(event.payload),
      replayed: false,
    };

    this.dlqRecords = [dlq, ...this.dlqRecords].slice(0, 80);
    return dlq;
  }

  private pushAlert(
    input: Omit<PipelineAlert, 'alertId' | 'createdAt' | 'acknowledged'>,
  ): void {
    this.alertSeq += 1;
    const alert: PipelineAlert = {
      alertId: `alrt-${String(this.alertSeq).padStart(5, '0')}`,
      createdAt: new Date().toISOString(),
      acknowledged: false,
      ...input,
    };
    this.alerts = [alert, ...this.alerts].slice(0, 60);
  }

  private getTotalLag(): number {
    return this.partitions.reduce((acc, p) => acc + p.lag, 0);
  }

  // --- Public Control Actions ---

  setConsumerRunning(running: boolean): void {
    this.consumerRunning = running;
    this.broadcast();
  }

  setProducerConfig(ratePerSec?: number, scenario?: FirmwareScenarioId): void {
    if (typeof ratePerSec === 'number') {
      this.producerRatePerSec = Math.max(0, Math.min(10, ratePerSec));
    }
    if (scenario) {
      this.activeScenario = scenario;
    }
    this.broadcast();
  }

  setSchemaConfig(compatibilityMode?: CompatibilityMode, driftPolicy?: DriftPolicy): void {
    if (compatibilityMode) {
      this.registry.setCompatibilityMode(compatibilityMode);
    }
    if (driftPolicy) {
      this.registry.setDriftPolicy(driftPolicy);
    }
    this.broadcast();
  }

  registerManualSchema(
    fields: SchemaFieldDef[],
    note: string,
    sourceFirmware: string,
    allowBreakingOverride: boolean,
  ) {
    const res = this.registry.registerManualSchema(
      fields,
      note,
      sourceFirmware,
      allowBreakingOverride,
    );
    if (res.ok && res.version) {
      this.totalSchemaEvolutions += 1;
      this.pushAlert({
        severity: 'INFO',
        category: 'SCHEMA_DRIFT',
        title: `Registered Schema ${res.version.version}`,
        summary: res.version.compatibilityNote,
        schemaVersion: res.version.version,
        fieldDiffs: res.diffs,
      });
      this.broadcast();
    }
    return res;
  }

  setSinkConfig(batchSizeThreshold: number, flushIntervalMs: number): void {
    this.sink.setConfig(batchSizeThreshold, flushIntervalMs);
    this.broadcast();
  }

  flushSinkNow(): void {
    this.sink.flush('MANUAL_FLUSH');
    this.broadcast();
  }

  replayDlqRecord(
    dlqId: string,
    patchedPayload?: Record<string, unknown>,
  ): { ok: boolean; error?: string; trace?: ProcessedEventTrace } {
    const target = this.dlqRecords.find((d) => d.dlqId === dlqId);
    if (!target) {
      return { ok: false, error: 'DLQ record not found' };
    }
    const payload = patchedPayload ?? target.rawPayload;
    const evt = this.produceCustomEvent(payload, 'dlq-replay');
    // Consume immediately if consumer is running so user sees instant feedback
    let trace: ProcessedEventTrace | undefined;
    if (this.consumerRunning) {
      const queued = this.partitionQueues[evt.partition].pop();
      if (queued) {
        trace = this.processEvent(queued);
        const pState = this.partitions[evt.partition];
        pState.committedOffset = queued.offset + 1;
        pState.lag = Math.max(0, pState.highWatermark - pState.committedOffset);
      }
    }
    target.replayed = true;
    target.replayedAt = new Date().toISOString();
    this.broadcast();
    return { ok: true, trace };
  }

  acknowledgeAlert(alertId: string): void {
    const target = this.alerts.find((a) => a.alertId === alertId);
    if (target) {
      target.acknowledged = true;
      target.acknowledgedAt = new Date().toISOString();
      this.broadcast();
    }
  }

  acknowledgeAllAlerts(): void {
    const now = new Date().toISOString();
    for (const a of this.alerts) {
      if (!a.acknowledged) {
        a.acknowledged = true;
        a.acknowledgedAt = now;
      }
    }
    this.broadcast();
  }

  exportWarehouse(format: 'csv' | 'ndjson'): string {
    return this.sink.exportRecords(format);
  }

  getSnapshot(): PipelineSnapshot {
    const sinkCfg = this.sink.getConfig();
    const totalConsumed = this.totalConsumed;
    const dqFailureRatePct =
      totalConsumed > 0 ? Math.round((this.totalDlq / totalConsumed) * 1000) / 10 : 0;

    const latestThroughput = this.throughputHistory[this.throughputHistory.length - 1];

    return {
      config: {
        consumerRunning: this.consumerRunning,
        producerRatePerSec: this.producerRatePerSec,
        activeScenario: this.activeScenario,
        compatibilityMode: this.registry.getCompatibilityMode(),
        driftPolicy: this.registry.getDriftPolicy(),
        batchSizeThreshold: sinkCfg.batchSizeThreshold,
        flushIntervalMs: sinkCfg.flushIntervalMs,
      },
      metrics: {
        totalProduced: this.totalProduced,
        totalConsumed: this.totalConsumed,
        totalCommitted: this.sink.getTotalCommittedCount(),
        totalDlq: this.totalDlq,
        totalSchemaEvolutions: this.totalSchemaEvolutions,
        totalDriftEvents: this.totalDriftEvents,
        consumerLagTotal: this.getTotalLag(),
        eventsPerSec: latestThroughput?.ingested ?? 0,
        dqFailureRatePct,
        avgSinkLatencyMs: this.sink.getAverageLatencyMs(),
        activeUnackedAlerts: this.alerts.filter((a) => !a.acknowledged).length,
      },
      partitions: this.partitions.map((p) => ({ ...p })),
      queueTail: [...this.queueTail],
      schemas: this.registry.getVersions(),
      recentTraces: [...this.recentTraces],
      sinkBuffer: this.sink.getBuffer(),
      warehouseColumns: this.sink.getColumns(),
      warehouseRecords: this.sink.getRecords(),
      batchCommits: this.sink.getCommits(),
      dlqRecords: [...this.dlqRecords],
      alerts: [...this.alerts],
      throughputHistory: [...this.throughputHistory],
    };
  }
}
