export type CompatibilityMode = 'BACKWARD' | 'FORWARD' | 'FULL' | 'NONE';

export type DriftPolicy = 'AUTO_EVOLVE_COMPATIBLE' | 'STRICT_REGISTRY' | 'FLEXIBLE_COERCE';

export type FieldType = 'string' | 'number' | 'integer' | 'boolean' | 'timestamp' | 'object' | 'array';

export interface SchemaFieldDef {
  name: string;
  type: FieldType;
  required: boolean;
  nullable: boolean;
  unit?: string;
  min?: number;
  max?: number;
  description?: string;
  aliases?: string[];
}

export interface SchemaVersion {
  version: string;
  versionNumber: number;
  subject: string;
  registeredAt: string;
  fields: SchemaFieldDef[];
  compatibilityNote: string;
  evolutionType: 'INITIAL' | 'ADDITIVE_COMPATIBLE' | 'COERCED_EXTENSION' | 'BREAKING_OVERRIDE';
  sourceFirmware: string;
}

export interface SchemaDiffItem {
  field: string;
  change:
    | 'ADDED_OPTIONAL'
    | 'ADDED_REQUIRED'
    | 'REMOVED'
    | 'TYPE_WIDENED'
    | 'TYPE_NARROWED'
    | 'TYPE_CHANGED'
    | 'ALIAS_MAPPED';
  oldType?: string;
  newType?: string;
  compatibleWith: CompatibilityMode[];
  detail: string;
}

export interface SchemaCheckResult {
  matchedVersion: string | null;
  driftDetected: boolean;
  compatible: boolean;
  action: 'MATCHED' | 'AUTO_EVOLVED' | 'COERCED_WITH_EXTRA' | 'REJECTED_BREAKING';
  newRegisteredVersion?: string;
  diffs: SchemaDiffItem[];
  reason: string;
}

export interface PartitionState {
  partitionId: number;
  topic: string;
  highWatermark: number;
  committedOffset: number;
  lag: number;
  lastMessageAt: string | null;
  messagesTotal: number;
}

export interface RawQueueEvent {
  id: string;
  topic: string;
  partition: number;
  offset: number;
  key: string;
  producedAt: string;
  firmwareProfile: string;
  payload: Record<string, unknown>;
}

export interface TransformStep {
  stage: 'NORMALIZE' | 'TYPE_CAST' | 'UNIT_CONVERT' | 'ENRICH' | 'QUALITY_CHECK';
  field: string;
  detail: string;
  status: 'APPLIED' | 'PASSED' | 'FAILED';
}

export interface NormalizedTelemetryRecord {
  recordId: string;
  eventId: string;
  partition: number;
  offset: number;
  deviceId: string;
  eventTimestamp: string;
  eventDate: string;
  ingestedAt: string;
  schemaVersion: string;
  firmwareVersion: string;
  temperatureC: number | null;
  humidityPct: number | null;
  batteryPct: number | null;
  vibrationMmS: number | null;
  pressureKpa: number | null;
  statusCode: string;
  siteId: string;
  region: string;
  deviceModel: string;
  criticalityTier: 'CRITICAL' | 'STANDARD' | 'LOW';
  driftApplied: boolean;
  extraAttributes: Record<string, unknown>;
  transformSteps: TransformStep[];
}

export interface WarehouseColumn {
  name: string;
  sqlType: string;
  nullable: boolean;
  addedInSchema: string;
  isDriftColumn: boolean;
}

export interface WarehouseBatchCommit {
  batchId: string;
  committedAt: string;
  trigger: 'SIZE_THRESHOLD' | 'FLUSH_INTERVAL' | 'MANUAL_FLUSH';
  recordCount: number;
  schemaVersions: string[];
  partitionsTouched: number[];
  bytesWritten: number;
  latencyMs: number;
  tableTarget: string;
}

export interface DeadLetterRecord {
  dlqId: string;
  eventId: string;
  failedAt: string;
  partition: number;
  offset: number;
  deviceId: string;
  failureCategory:
    | 'SCHEMA_COMPATIBILITY'
    | 'TYPE_CAST_ERROR'
    | 'DATA_QUALITY_VIOLATION'
    | 'MALFORMED_PAYLOAD';
  errorCode: string;
  errorMessage: string;
  rawPayload: Record<string, unknown>;
  inferredFields: SchemaFieldDef[];
  replayed: boolean;
  replayedAt?: string;
}

export interface PipelineAlert {
  alertId: string;
  createdAt: string;
  severity: 'INFO' | 'WARN' | 'CRITICAL';
  category: 'SCHEMA_DRIFT' | 'COMPATIBILITY_BLOCK' | 'DATA_QUALITY' | 'CONSUMER_LAG';
  title: string;
  summary: string;
  schemaVersion?: string;
  fieldDiffs?: SchemaDiffItem[];
  acknowledged: boolean;
  acknowledgedAt?: string;
  relatedDlqId?: string;
}

export interface ThroughputPoint {
  timestamp: string;
  ingested: number;
  evolved: number;
  dlq: number;
  batchLatencyMs: number;
}

export type FirmwareScenarioId =
  | 'MIXED_FLEET'
  | 'STEADY_V1'
  | 'ROLLOUT_V2_ADDITIVE'
  | 'DRIFT_V2_TYPE_UNIT'
  | 'DRIFT_V3_NESTED_RENAME'
  | 'BREAKING_MALFORMED';

export interface ProcessedEventTrace {
  event: RawQueueEvent;
  schemaCheck: SchemaCheckResult;
  outcome: 'SINK_BUFFERED' | 'DLQ_ROUTED';
  normalized?: NormalizedTelemetryRecord;
  dlqRecord?: DeadLetterRecord;
  processedAt: string;
}

export interface PipelineMetrics {
  totalProduced: number;
  totalConsumed: number;
  totalCommitted: number;
  totalDlq: number;
  totalSchemaEvolutions: number;
  totalDriftEvents: number;
  consumerLagTotal: number;
  eventsPerSec: number;
  dqFailureRatePct: number;
  avgSinkLatencyMs: number;
  activeUnackedAlerts: number;
}

export interface PipelineConfig {
  consumerRunning: boolean;
  producerRatePerSec: number;
  activeScenario: FirmwareScenarioId;
  compatibilityMode: CompatibilityMode;
  driftPolicy: DriftPolicy;
  batchSizeThreshold: number;
  flushIntervalMs: number;
}

export interface PipelineSnapshot {
  config: PipelineConfig;
  metrics: PipelineMetrics;
  partitions: PartitionState[];
  queueTail: RawQueueEvent[];
  schemas: SchemaVersion[];
  recentTraces: ProcessedEventTrace[];
  sinkBuffer: NormalizedTelemetryRecord[];
  warehouseColumns: WarehouseColumn[];
  warehouseRecords: NormalizedTelemetryRecord[];
  batchCommits: WarehouseBatchCommit[];
  dlqRecords: DeadLetterRecord[];
  alerts: PipelineAlert[];
  throughputHistory: ThroughputPoint[];
}
