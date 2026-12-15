import type {
  NormalizedTelemetryRecord,
  WarehouseBatchCommit,
  WarehouseColumn,
} from '../../shared/pipelineTypes.ts';

const BASE_COLUMNS: WarehouseColumn[] = [
  { name: 'record_id', sqlType: 'VARCHAR(64)', nullable: false, addedInSchema: 'v1.0.0', isDriftColumn: false },
  { name: 'device_id', sqlType: 'VARCHAR(64)', nullable: false, addedInSchema: 'v1.0.0', isDriftColumn: false },
  { name: 'event_timestamp', sqlType: 'TIMESTAMPTZ', nullable: false, addedInSchema: 'v1.0.0', isDriftColumn: false },
  { name: 'event_date', sqlType: 'DATE', nullable: false, addedInSchema: 'v1.0.0', isDriftColumn: false },
  { name: 'site_id', sqlType: 'VARCHAR(64)', nullable: false, addedInSchema: 'v1.0.0', isDriftColumn: false },
  { name: 'firmware_version', sqlType: 'VARCHAR(32)', nullable: false, addedInSchema: 'v1.0.0', isDriftColumn: false },
  { name: 'schema_version', sqlType: 'VARCHAR(16)', nullable: false, addedInSchema: 'v1.0.0', isDriftColumn: false },
  { name: 'temperature_c', sqlType: 'DOUBLE', nullable: false, addedInSchema: 'v1.0.0', isDriftColumn: false },
  { name: 'humidity_pct', sqlType: 'DOUBLE', nullable: true, addedInSchema: 'v1.0.0', isDriftColumn: false },
  { name: 'battery_pct', sqlType: 'INTEGER', nullable: true, addedInSchema: 'v1.0.0', isDriftColumn: false },
  { name: 'status_code', sqlType: 'VARCHAR(24)', nullable: true, addedInSchema: 'v1.0.0', isDriftColumn: false },
  { name: 'extra_attributes', sqlType: 'VARIANT_JSON', nullable: true, addedInSchema: 'v1.0.0', isDriftColumn: false },
];

export class WarehouseSink {
  private buffer: NormalizedTelemetryRecord[] = [];
  private records: NormalizedTelemetryRecord[] = [];
  private commits: WarehouseBatchCommit[] = [];
  private columns: WarehouseColumn[] = [];
  private batchSizeThreshold = 8;
  private flushIntervalMs = 2500;
  private lastFlushTime = Date.now();
  private batchCounter = 0;

  constructor() {
    this.reset();
  }

  reset(): void {
    this.buffer = [];
    this.records = [];
    this.commits = [];
    this.columns = BASE_COLUMNS.map((c) => ({ ...c }));
    this.batchSizeThreshold = 8;
    this.flushIntervalMs = 2500;
    this.lastFlushTime = Date.now();
    this.batchCounter = 0;
  }

  setConfig(batchSizeThreshold: number, flushIntervalMs: number): void {
    this.batchSizeThreshold = Math.max(2, Math.min(50, batchSizeThreshold));
    this.flushIntervalMs = Math.max(500, Math.min(15000, flushIntervalMs));
  }

  getConfig(): { batchSizeThreshold: number; flushIntervalMs: number } {
    return {
      batchSizeThreshold: this.batchSizeThreshold,
      flushIntervalMs: this.flushIntervalMs,
    };
  }

  enqueue(record: NormalizedTelemetryRecord): WarehouseBatchCommit | null {
    this.evolveColumnsForRecord(record);
    this.buffer.push(record);

    if (this.buffer.length >= this.batchSizeThreshold) {
      return this.flush('SIZE_THRESHOLD');
    }
    return null;
  }

  checkIntervalFlush(): WarehouseBatchCommit | null {
    if (this.buffer.length === 0) return null;
    if (Date.now() - this.lastFlushTime >= this.flushIntervalMs) {
      return this.flush('FLUSH_INTERVAL');
    }
    return null;
  }

  flush(trigger: WarehouseBatchCommit['trigger']): WarehouseBatchCommit | null {
    if (this.buffer.length === 0) {
      this.lastFlushTime = Date.now();
      return null;
    }

    const start = performance.now();
    const batchRecords = this.buffer.splice(0, this.buffer.length);
    this.lastFlushTime = Date.now();
    this.batchCounter += 1;

    // Prepend newest committed records to the warehouse view (cap stored display rows at 200)
    this.records = [...batchRecords.reverse(), ...this.records].slice(0, 200);

    const serializedSize = JSON.stringify(batchRecords).length;
    const schemaSet = Array.from(new Set(batchRecords.map((r) => r.schemaVersion)));
    const partitionSet = Array.from(new Set(batchRecords.map((r) => r.partition))).sort(
      (a, b) => a - b,
    );

    const commit: WarehouseBatchCommit = {
      batchId: `batch-${String(this.batchCounter).padStart(5, '0')}`,
      committedAt: new Date().toISOString(),
      trigger,
      recordCount: batchRecords.length,
      schemaVersions: schemaSet,
      partitionsTouched: partitionSet,
      bytesWritten: serializedSize,
      latencyMs: Math.max(2, Math.round((performance.now() - start) * 100) / 100 + 4),
      tableTarget: 'lakehouse.iot.analytics_telemetry',
    };

    this.commits = [commit, ...this.commits].slice(0, 60);
    return commit;
  }

  private evolveColumnsForRecord(record: NormalizedTelemetryRecord): void {
    const existingNames = new Set(this.columns.map((c) => c.name));

    if (record.vibrationMmS !== null && !existingNames.has('vibration_mm_s')) {
      this.columns.push({
        name: 'vibration_mm_s',
        sqlType: 'DOUBLE',
        nullable: true,
        addedInSchema: record.schemaVersion,
        isDriftColumn: true,
      });
      existingNames.add('vibration_mm_s');
    }

    if (record.pressureKpa !== null && !existingNames.has('pressure_kpa')) {
      this.columns.push({
        name: 'pressure_kpa',
        sqlType: 'DOUBLE',
        nullable: true,
        addedInSchema: record.schemaVersion,
        isDriftColumn: true,
      });
      existingNames.add('pressure_kpa');
    }

    for (const [key, val] of Object.entries(record.extraAttributes)) {
      const colName = key.replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();
      if (!existingNames.has(colName)) {
        const sqlType =
          typeof val === 'number'
            ? Number.isInteger(val)
              ? 'INTEGER'
              : 'DOUBLE'
            : typeof val === 'boolean'
              ? 'BOOLEAN'
              : 'VARCHAR(128)';
        this.columns.push({
          name: colName,
          sqlType,
          nullable: true,
          addedInSchema: record.schemaVersion,
          isDriftColumn: true,
        });
        existingNames.add(colName);
      }
    }
  }

  getBuffer(): NormalizedTelemetryRecord[] {
    return [...this.buffer];
  }

  getRecords(): NormalizedTelemetryRecord[] {
    return [...this.records];
  }

  getCommits(): WarehouseBatchCommit[] {
    return [...this.commits];
  }

  getColumns(): WarehouseColumn[] {
    return [...this.columns];
  }

  getTotalCommittedCount(): number {
    return this.commits.reduce((acc, c) => acc + c.recordCount, 0);
  }

  getAverageLatencyMs(): number {
    if (this.commits.length === 0) return 0;
    const sum = this.commits.reduce((acc, c) => acc + c.latencyMs, 0);
    return Math.round((sum / this.commits.length) * 10) / 10;
  }

  exportRecords(format: 'csv' | 'ndjson'): string {
    if (format === 'ndjson') {
      return this.records.map((r) => JSON.stringify(r)).join('\n');
    }

    const headers = [
      'record_id',
      'device_id',
      'event_timestamp',
      'event_date',
      'site_id',
      'region',
      'firmware_version',
      'schema_version',
      'temperature_c',
      'humidity_pct',
      'battery_pct',
      'vibration_mm_s',
      'pressure_kpa',
      'status_code',
      'drift_applied',
      'extra_attributes',
    ];
    const escape = (val: unknown) => {
      const str = val === null || val === undefined ? '' : String(val);
      return `"${str.replace(/"/g, '""')}"`;
    };
    const rows = this.records.map((r) =>
      [
        r.recordId,
        r.deviceId,
        r.eventTimestamp,
        r.eventDate,
        r.siteId,
        r.region,
        r.firmwareVersion,
        r.schemaVersion,
        r.temperatureC,
        r.humidityPct,
        r.batteryPct,
        r.vibrationMmS,
        r.pressureKpa,
        r.statusCode,
        r.driftApplied,
        JSON.stringify(r.extraAttributes),
      ]
        .map(escape)
        .join(','),
    );
    return [headers.join(','), ...rows].join('\n');
  }
}
