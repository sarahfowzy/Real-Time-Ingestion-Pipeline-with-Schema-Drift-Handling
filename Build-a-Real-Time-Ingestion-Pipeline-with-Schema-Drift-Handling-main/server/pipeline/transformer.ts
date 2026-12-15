import type {
  NormalizedTelemetryRecord,
  RawQueueEvent,
  SchemaCheckResult,
  TransformStep,
} from '../../shared/pipelineTypes.ts';
import { CANONICAL_ALIAS_MAP } from './schemaRegistry.ts';

interface DeviceDimension {
  siteId: string;
  region: string;
  deviceModel: string;
  criticalityTier: 'CRITICAL' | 'STANDARD' | 'LOW';
}

const DEVICE_REGISTRY: Record<string, DeviceDimension> = {
  'iot-turbine-01': {
    siteId: 'plant-us-west-04',
    region: 'us-west-2',
    deviceModel: 'Siemens-SG-400',
    criticalityTier: 'CRITICAL',
  },
  'iot-chiller-02': {
    siteId: 'coldchain-eu-01',
    region: 'eu-central-1',
    deviceModel: 'ThermoEdge-X8',
    criticalityTier: 'CRITICAL',
  },
  'iot-pump-03': {
    siteId: 'refinery-us-east-02',
    region: 'us-east-1',
    deviceModel: 'FlowSense-Pro',
    criticalityTier: 'STANDARD',
  },
  'iot-hvac-04': {
    siteId: 'warehouse-ap-03',
    region: 'ap-northeast-1',
    deviceModel: 'AirNode-M2',
    criticalityTier: 'STANDARD',
  },
  'iot-solar-05': {
    siteId: 'grid-us-west-01',
    region: 'us-west-1',
    deviceModel: 'Helios-Inv-9',
    criticalityTier: 'LOW',
  },
};

export interface TransformOutcome {
  ok: boolean;
  record?: NormalizedTelemetryRecord;
  failureCategory?: 'TYPE_CAST_ERROR' | 'DATA_QUALITY_VIOLATION' | 'MALFORMED_PAYLOAD';
  errorCode?: string;
  errorMessage?: string;
}

function toNumber(val: unknown): { ok: boolean; value: number | null } {
  if (val === null || val === undefined) return { ok: true, value: null };
  if (typeof val === 'number') {
    if (Number.isNaN(val) || !Number.isFinite(val)) return { ok: false, value: null };
    return { ok: true, value: Math.round(val * 100) / 100 };
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed === '') return { ok: true, value: null };
    const parsed = Number(trimmed);
    if (Number.isNaN(parsed) || !Number.isFinite(parsed)) return { ok: false, value: null };
    return { ok: true, value: Math.round(parsed * 100) / 100 };
  }
  return { ok: false, value: null };
}

function normalizeTimestamp(raw: unknown): { ok: boolean; iso: string; detail: string } {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = raw < 10_000_000_000 ? raw * 1000 : raw;
    const dt = new Date(ms);
    if (!Number.isNaN(dt.getTime())) {
      return {
        ok: true,
        iso: dt.toISOString(),
        detail: `Epoch ${raw} cast to ISO-8601 UTC`,
      };
    }
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    if (/^\d+$/.test(raw.trim())) {
      const num = Number(raw.trim());
      const ms = num < 10_000_000_000 ? num * 1000 : num;
      const dt = new Date(ms);
      if (!Number.isNaN(dt.getTime())) {
        return {
          ok: true,
          iso: dt.toISOString(),
          detail: `String epoch '${raw}' cast to ISO-8601 UTC`,
        };
      }
    }
    const dt = new Date(raw);
    if (!Number.isNaN(dt.getTime())) {
      return {
        ok: true,
        iso: dt.toISOString(),
        detail: raw.endsWith('Z')
          ? 'Validated ISO-8601 UTC timestamp'
          : `Normalized '${raw}' to UTC ISO-8601`,
      };
    }
  }
  return { ok: false, iso: '', detail: `Invalid timestamp '${String(raw)}'` };
}

const CANONICAL_CORE_COLUMNS = new Set([
  'device_id',
  'timestamp',
  'firmware_version',
  'temperature_c',
  'humidity_pct',
  'battery_pct',
  'vibration_mm_s',
  'pressure_kpa',
  'status',
  'unit',
]);

export function transformPayload(
  event: RawQueueEvent,
  schemaCheck: SchemaCheckResult,
): TransformOutcome {
  const payload = event.payload;
  const steps: TransformStep[] = [];
  const normalizedMap: Record<string, unknown> = {};
  let sawFahrenheitField = false;

  // Stage 1: Field & Nested Envelope Normalization
  for (const [rawKey, rawVal] of Object.entries(payload)) {
    if (rawKey === 'schema_version') continue;

    if (
      (rawKey === 'metrics' || rawKey === 'telemetry' || rawKey === 'readings') &&
      rawVal !== null &&
      typeof rawVal === 'object' &&
      !Array.isArray(rawVal)
    ) {
      steps.push({
        stage: 'NORMALIZE',
        field: rawKey,
        detail: `Unpacked nested envelope '${rawKey}' into top-level fields`,
        status: 'APPLIED',
      });
      for (const [subKey, subVal] of Object.entries(rawVal as Record<string, unknown>)) {
        const canonical = CANONICAL_ALIAS_MAP[subKey] ?? subKey;
        if (subKey === 'temp_f' || subKey === 'temperature_f') sawFahrenheitField = true;
        if (canonical !== subKey) {
          steps.push({
            stage: 'NORMALIZE',
            field: canonical,
            detail: `Mapped nested alias '${rawKey}.${subKey}' → '${canonical}'`,
            status: 'APPLIED',
          });
        }
        normalizedMap[canonical] = subVal;
      }
      continue;
    }

    const canonical = CANONICAL_ALIAS_MAP[rawKey] ?? rawKey;
    if (rawKey === 'temp_f' || rawKey === 'temperature_f') sawFahrenheitField = true;
    if (canonical !== rawKey) {
      steps.push({
        stage: 'NORMALIZE',
        field: canonical,
        detail: `Normalized alias '${rawKey}' → '${canonical}'`,
        status: 'APPLIED',
      });
    }
    normalizedMap[canonical] = rawVal;
  }

  // Required device_id validation
  const deviceId =
    typeof normalizedMap.device_id === 'string' ? normalizedMap.device_id.trim() : '';
  if (!deviceId) {
    return {
      ok: false,
      failureCategory: 'DATA_QUALITY_VIOLATION',
      errorCode: 'DQ_MISSING_DEVICE_ID',
      errorMessage: 'Required canonical field device_id is missing or empty after normalization.',
    };
  }

  // Stage 2: Type Casting — Timestamp
  const tsCheck = normalizeTimestamp(normalizedMap.timestamp);
  if (!tsCheck.ok) {
    return {
      ok: false,
      failureCategory: 'TYPE_CAST_ERROR',
      errorCode: 'CAST_INVALID_TIMESTAMP',
      errorMessage: tsCheck.detail,
    };
  }
  steps.push({
    stage: 'TYPE_CAST',
    field: 'event_timestamp',
    detail: tsCheck.detail,
    status: 'APPLIED',
  });

  // Stage 2b: Type Casting — Numeric Metrics
  const tempCast = toNumber(normalizedMap.temperature_c);
  if (!tempCast.ok || tempCast.value === null) {
    return {
      ok: false,
      failureCategory: 'TYPE_CAST_ERROR',
      errorCode: 'CAST_INVALID_TEMPERATURE',
      errorMessage: `Unable to cast temperature_c value '${String(normalizedMap.temperature_c)}' to float64.`,
    };
  }
  if (typeof normalizedMap.temperature_c === 'string') {
    steps.push({
      stage: 'TYPE_CAST',
      field: 'temperature_c',
      detail: `Cast string '${normalizedMap.temperature_c}' → float64 (${tempCast.value})`,
      status: 'APPLIED',
    });
  }

  let temperatureC = tempCast.value;
  const unitHint = typeof normalizedMap.unit === 'string' ? normalizedMap.unit.toUpperCase() : '';
  if (sawFahrenheitField || unitHint === 'F' || unitHint === 'FAHRENHEIT') {
    const converted = Math.round((((temperatureC - 32) * 5) / 9) * 100) / 100;
    steps.push({
      stage: 'UNIT_CONVERT',
      field: 'temperature_c',
      detail: `Converted ${temperatureC}°F → ${converted}°C`,
      status: 'APPLIED',
    });
    temperatureC = converted;
  }

  const humCast = toNumber(normalizedMap.humidity_pct);
  if (!humCast.ok) {
    return {
      ok: false,
      failureCategory: 'TYPE_CAST_ERROR',
      errorCode: 'CAST_INVALID_HUMIDITY',
      errorMessage: `Unable to cast humidity_pct '${String(normalizedMap.humidity_pct)}' to float64.`,
    };
  }

  const battCast = toNumber(normalizedMap.battery_pct);
  if (!battCast.ok) {
    return {
      ok: false,
      failureCategory: 'TYPE_CAST_ERROR',
      errorCode: 'CAST_INVALID_BATTERY',
      errorMessage: `Unable to cast battery_pct '${String(normalizedMap.battery_pct)}' to integer.`,
    };
  }

  const vibCast = toNumber(normalizedMap.vibration_mm_s);
  if (!vibCast.ok) {
    return {
      ok: false,
      failureCategory: 'TYPE_CAST_ERROR',
      errorCode: 'CAST_INVALID_VIBRATION',
      errorMessage: `Unable to cast vibration_mm_s '${String(normalizedMap.vibration_mm_s)}' to float64.`,
    };
  }

  const pressCast = toNumber(normalizedMap.pressure_kpa);
  if (!pressCast.ok) {
    return {
      ok: false,
      failureCategory: 'TYPE_CAST_ERROR',
      errorCode: 'CAST_INVALID_PRESSURE',
      errorMessage: `Unable to cast pressure_kpa '${String(normalizedMap.pressure_kpa)}' to float64.`,
    };
  }

  // Stage 3: Data Quality Range Checks
  if (temperatureC < -50 || temperatureC > 150) {
    return {
      ok: false,
      failureCategory: 'DATA_QUALITY_VIOLATION',
      errorCode: 'DQ_TEMP_OUT_OF_RANGE',
      errorMessage: `temperature_c=${temperatureC}°C violates physical sensor bounds [-50°C, 150°C].`,
    };
  }
  if (humCast.value !== null && (humCast.value < 0 || humCast.value > 100)) {
    return {
      ok: false,
      failureCategory: 'DATA_QUALITY_VIOLATION',
      errorCode: 'DQ_HUMIDITY_OUT_OF_RANGE',
      errorMessage: `humidity_pct=${humCast.value}% violates valid percentage bounds [0%, 100%].`,
    };
  }
  if (battCast.value !== null && (battCast.value < 0 || battCast.value > 100)) {
    return {
      ok: false,
      failureCategory: 'DATA_QUALITY_VIOLATION',
      errorCode: 'DQ_BATTERY_OUT_OF_RANGE',
      errorMessage: `battery_pct=${battCast.value}% violates valid charge bounds [0%, 100%].`,
    };
  }
  steps.push({
    stage: 'QUALITY_CHECK',
    field: 'telemetry_bounds',
    detail: 'All numeric metrics passed physical sensor range & nullability invariants',
    status: 'PASSED',
  });

  // Stage 4: Dimension Enrichment (Device Registry Join)
  const dim: DeviceDimension = DEVICE_REGISTRY[deviceId] ?? {
    siteId: 'edge-unassigned',
    region: 'us-west-2',
    deviceModel: 'Generic-IoT-Node',
    criticalityTier: 'STANDARD',
  };
  steps.push({
    stage: 'ENRICH',
    field: 'device_metadata',
    detail: `Joined site='${dim.siteId}', region='${dim.region}', tier='${dim.criticalityTier}'`,
    status: 'APPLIED',
  });

  // Collect extra / drifted attributes cleanly into variant attribute column
  const extraAttributes: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(normalizedMap)) {
    if (!CANONICAL_CORE_COLUMNS.has(k)) {
      extraAttributes[k] = v;
    }
  }

  const firmwareVersion =
    typeof normalizedMap.firmware_version === 'string' && normalizedMap.firmware_version.trim()
      ? normalizedMap.firmware_version.trim()
      : 'unknown';

  const statusCode =
    typeof normalizedMap.status === 'string' && normalizedMap.status.trim()
      ? normalizedMap.status.trim().toUpperCase()
      : 'OK';

  const record: NormalizedTelemetryRecord = {
    recordId: `rec-${event.partition}-${event.offset}-${Date.now().toString(36)}`,
    eventId: event.id,
    partition: event.partition,
    offset: event.offset,
    deviceId,
    eventTimestamp: tsCheck.iso,
    eventDate: tsCheck.iso.slice(0, 10),
    ingestedAt: new Date().toISOString(),
    schemaVersion: schemaCheck.matchedVersion ?? 'v1.0.0',
    firmwareVersion,
    temperatureC,
    humidityPct: humCast.value,
    batteryPct: battCast.value !== null ? Math.round(battCast.value) : null,
    vibrationMmS: vibCast.value,
    pressureKpa: pressCast.value,
    statusCode,
    siteId: dim.siteId,
    region: dim.region,
    deviceModel: dim.deviceModel,
    criticalityTier: dim.criticalityTier,
    driftApplied: schemaCheck.driftDetected,
    extraAttributes,
    transformSteps: steps,
  };

  return { ok: true, record };
}
