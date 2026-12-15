import type {
  CompatibilityMode,
  DriftPolicy,
  FieldType,
  SchemaCheckResult,
  SchemaDiffItem,
  SchemaFieldDef,
  SchemaVersion,
} from '../../shared/pipelineTypes.ts';

const SUBJECT = 'iot.telemetry-value';

// Canonical field mapping aliases across IoT firmware generations
export const CANONICAL_ALIAS_MAP: Record<string, string> = {
  device_id: 'device_id',
  deviceId: 'device_id',
  dev_id: 'device_id',
  devId: 'device_id',
  sensor_id: 'device_id',
  timestamp: 'timestamp',
  ts: 'timestamp',
  recorded_at: 'timestamp',
  event_time: 'timestamp',
  firmware_version: 'firmware_version',
  fw_ver: 'firmware_version',
  fw: 'firmware_version',
  temperature_c: 'temperature_c',
  temp_c: 'temperature_c',
  temperatureCelsius: 'temperature_c',
  temp_f: 'temperature_c',
  temperature_f: 'temperature_c',
  humidity_pct: 'humidity_pct',
  humidity: 'humidity_pct',
  hum_pct: 'humidity_pct',
  battery_pct: 'battery_pct',
  battery: 'battery_pct',
  batt_level: 'battery_pct',
  vibration_mm_s: 'vibration_mm_s',
  vibration: 'vibration_mm_s',
  pressure_kpa: 'pressure_kpa',
  pressure: 'pressure_kpa',
  status: 'status',
  state: 'status',
  unit: 'unit',
};

const INITIAL_V1_FIELDS: SchemaFieldDef[] = [
  {
    name: 'device_id',
    type: 'string',
    required: true,
    nullable: false,
    description: 'Unique edge sensor identifier',
  },
  {
    name: 'timestamp',
    type: 'timestamp',
    required: true,
    nullable: false,
    description: 'Device event UTC timestamp or epoch',
  },
  {
    name: 'firmware_version',
    type: 'string',
    required: true,
    nullable: false,
    description: 'Edge firmware semantic version',
  },
  {
    name: 'temperature_c',
    type: 'number',
    required: true,
    nullable: false,
    unit: '°C',
    min: -50,
    max: 150,
    description: 'Ambient or enclosure temperature in Celsius',
  },
  {
    name: 'humidity_pct',
    type: 'number',
    required: false,
    nullable: true,
    unit: '%',
    min: 0,
    max: 100,
    description: 'Relative humidity percentage',
  },
  {
    name: 'battery_pct',
    type: 'integer',
    required: false,
    nullable: true,
    unit: '%',
    min: 0,
    max: 100,
    description: 'Remaining battery charge',
  },
  {
    name: 'status',
    type: 'string',
    required: false,
    nullable: true,
    description: 'Operational health state reported by device',
  },
];

export class SchemaRegistry {
  private versions: SchemaVersion[] = [];
  private compatibilityMode: CompatibilityMode = 'BACKWARD';
  private driftPolicy: DriftPolicy = 'AUTO_EVOLVE_COMPATIBLE';

  constructor() {
    this.reset();
  }

  reset(): void {
    this.compatibilityMode = 'BACKWARD';
    this.driftPolicy = 'AUTO_EVOLVE_COMPATIBLE';
    this.versions = [
      {
        version: 'v1.0.0',
        versionNumber: 1,
        subject: SUBJECT,
        registeredAt: new Date(Date.now() - 3600_000).toISOString(),
        fields: INITIAL_V1_FIELDS.map((f) => ({ ...f })),
        compatibilityNote: 'Baseline IoT telemetry contract for Gen-1 edge gateways.',
        evolutionType: 'INITIAL',
        sourceFirmware: 'fw-1.4.2',
      },
    ];
  }

  getCompatibilityMode(): CompatibilityMode {
    return this.compatibilityMode;
  }

  setCompatibilityMode(mode: CompatibilityMode): void {
    this.compatibilityMode = mode;
  }

  getDriftPolicy(): DriftPolicy {
    return this.driftPolicy;
  }

  setDriftPolicy(policy: DriftPolicy): void {
    this.driftPolicy = policy;
  }

  getVersions(): SchemaVersion[] {
    return this.versions.map((v) => ({
      ...v,
      fields: v.fields.map((f) => ({ ...f })),
    }));
  }

  getLatestVersion(): SchemaVersion {
    return this.versions[this.versions.length - 1];
  }

  /**
   * Flattens single-level nested metric envelopes (e.g. `metrics: { temp: 24.5 }`)
   * and maps known aliases so schema inference compares canonical fields cleanly.
   */
  extractObservedKeys(payload: Record<string, unknown>): Record<string, unknown> {
    const flattened: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(payload)) {
      if (key === 'schema_version') continue;
      if (
        (key === 'metrics' || key === 'telemetry' || key === 'readings') &&
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value)
      ) {
        for (const [subKey, subVal] of Object.entries(value as Record<string, unknown>)) {
          const mappedSub = CANONICAL_ALIAS_MAP[subKey] ?? subKey;
          flattened[mappedSub] = subVal;
        }
      } else {
        const mapped = CANONICAL_ALIAS_MAP[key] ?? key;
        flattened[mapped] = value;
      }
    }
    return flattened;
  }

  inferFieldType(name: string, value: unknown): FieldType {
    if (value === null || value === undefined) return 'string';
    if (name === 'timestamp' || name.endsWith('_at') || name.endsWith('_timestamp')) {
      return 'timestamp';
    }
    if (typeof value === 'boolean') return 'boolean';
    if (typeof value === 'number') {
      return Number.isInteger(value) ? 'integer' : 'number';
    }
    if (typeof value === 'string') {
      if (
        (name.includes('temp') ||
          name.includes('humidity') ||
          name.includes('battery') ||
          name.includes('vibration') ||
          name.includes('pressure')) &&
        value.trim() !== '' &&
        !Number.isNaN(Number(value))
      ) {
        return Number.isInteger(Number(value)) ? 'integer' : 'number';
      }
      return 'string';
    }
    if (Array.isArray(value)) return 'array';
    return 'object';
  }

  inferSchemaFromPayload(payload: Record<string, unknown>): SchemaFieldDef[] {
    const observed = this.extractObservedKeys(payload);
    return Object.entries(observed).map(([name, val]) => ({
      name,
      type: this.inferFieldType(name, val),
      required: name === 'device_id' || name === 'timestamp',
      nullable: val === null,
      description: `Observed in payload (${name})`,
    }));
  }

  private isTypeWidening(oldType: FieldType, newType: FieldType): boolean {
    if (oldType === newType) return true;
    if (oldType === 'integer' && newType === 'number') return true;
    return false;
  }

  private isTypeNarrowing(oldType: FieldType, newType: FieldType): boolean {
    if (oldType === 'number' && newType === 'integer') return true;
    return false;
  }

  /**
   * Computes semantic diffs between a reference schema and an incoming candidate field list.
   */
  diffSchemas(baseFields: SchemaFieldDef[], candidateFields: SchemaFieldDef[]): SchemaDiffItem[] {
    const baseMap = new Map(baseFields.map((f) => [f.name, f]));
    const candMap = new Map(candidateFields.map((f) => [f.name, f]));
    const diffs: SchemaDiffItem[] = [];

    for (const cand of candidateFields) {
      const existing = baseMap.get(cand.name);
      if (!existing) {
        if (cand.required) {
          diffs.push({
            field: cand.name,
            change: 'ADDED_REQUIRED',
            newType: cand.type,
            compatibleWith: ['FORWARD', 'NONE'],
            detail: `Added required field '${cand.name}' (${cand.type}) without default`,
          });
        } else {
          diffs.push({
            field: cand.name,
            change: 'ADDED_OPTIONAL',
            newType: cand.type,
            compatibleWith: ['BACKWARD', 'FORWARD', 'FULL', 'NONE'],
            detail: `Added optional field '${cand.name}' (${cand.type})`,
          });
        }
      } else if (existing.type !== cand.type) {
        if (this.isTypeWidening(existing.type, cand.type)) {
          diffs.push({
            field: cand.name,
            change: 'TYPE_WIDENED',
            oldType: existing.type,
            newType: cand.type,
            compatibleWith: ['BACKWARD', 'FULL', 'NONE'],
            detail: `Widened '${cand.name}' from ${existing.type} to ${cand.type}`,
          });
        } else if (this.isTypeNarrowing(existing.type, cand.type)) {
          // Integer value observed for a number field is valid data, not a breaking schema change
          continue;
        } else {
          diffs.push({
            field: cand.name,
            change: 'TYPE_CHANGED',
            oldType: existing.type,
            newType: cand.type,
            compatibleWith: ['NONE'],
            detail: `Incompatible type change on '${cand.name}': ${existing.type} → ${cand.type}`,
          });
        }
      }
    }

    for (const base of baseFields) {
      if (!candMap.has(base.name)) {
        if (base.required) {
          diffs.push({
            field: base.name,
            change: 'REMOVED',
            oldType: base.type,
            compatibleWith: ['NONE'],
            detail: `Missing required field '${base.name}' (${base.type})`,
          });
        }
        // Optional fields omitted from a single telemetry packet are permitted under JSON Schema
      }
    }

    return diffs;
  }

  /**
   * Evaluates an incoming raw payload against the Schema Registry, applying the active
   * CompatibilityMode and DriftPolicy.
   */
  evaluatePayload(payload: Record<string, unknown>): SchemaCheckResult {
    const latest = this.getLatestVersion();
    const observed = this.extractObservedKeys(payload);
    const baseFieldMap = new Map(latest.fields.map((f) => [f.name, f]));

    const diffs: SchemaDiffItem[] = [];

    // 1. Check required fields present and non-empty
    for (const field of latest.fields) {
      if (field.required) {
        const val = observed[field.name];
        if (val === undefined || val === null || (typeof val === 'string' && val.trim() === '')) {
          diffs.push({
            field: field.name,
            change: 'REMOVED',
            oldType: field.type,
            compatibleWith: ['NONE'],
            detail: `Required field '${field.name}' is missing or null`,
          });
        }
      }
    }

    // 2. Check alias mappings & extra unknown fields
    for (const rawKey of Object.keys(payload)) {
      if (rawKey === 'schema_version') continue;
      if (rawKey === 'metrics' || rawKey === 'telemetry' || rawKey === 'readings') {
        diffs.push({
          field: rawKey,
          change: 'ALIAS_MAPPED',
          oldType: 'object',
          newType: 'flattened',
          compatibleWith: ['BACKWARD', 'FORWARD', 'FULL', 'NONE'],
          detail: `Nested envelope '${rawKey}' flattened into canonical telemetry columns`,
        });
        continue;
      }
      const mapped = CANONICAL_ALIAS_MAP[rawKey];
      if (mapped && mapped !== rawKey) {
        diffs.push({
          field: `${rawKey} → ${mapped}`,
          change: 'ALIAS_MAPPED',
          oldType: rawKey,
          newType: mapped,
          compatibleWith: ['BACKWARD', 'FORWARD', 'FULL', 'NONE'],
          detail: `Renamed/aliased field '${rawKey}' normalized to '${mapped}'`,
        });
      }
    }

    // 3. Compare observed canonical fields against registered schema
    for (const [key, val] of Object.entries(observed)) {
      const existing = baseFieldMap.get(key);
      const observedType = this.inferFieldType(key, val);

      if (!existing) {
        diffs.push({
          field: key,
          change: 'ADDED_OPTIONAL',
          newType: observedType,
          compatibleWith: ['BACKWARD', 'FORWARD', 'FULL', 'NONE'],
          detail: `New field '${key}' (${observedType}) introduced in stream`,
        });
      } else if (existing.type !== observedType) {
        if (this.isTypeWidening(existing.type, observedType)) {
          diffs.push({
            field: key,
            change: 'TYPE_WIDENED',
            oldType: existing.type,
            newType: observedType,
            compatibleWith: ['BACKWARD', 'FULL', 'NONE'],
            detail: `Numeric widening on '${key}': ${existing.type} → ${observedType}`,
          });
        } else if (!this.isTypeNarrowing(existing.type, observedType)) {
          diffs.push({
            field: key,
            change: 'TYPE_CHANGED',
            oldType: existing.type,
            newType: observedType,
            compatibleWith: ['NONE'],
            detail: `Type mismatch on '${key}': expected ${existing.type}, received ${typeof val}`,
          });
        }
      }
    }

    const structuralDiffs = diffs.filter((d) => d.change !== 'ALIAS_MAPPED');
    const hasDrift = diffs.length > 0;

    if (!hasDrift) {
      return {
        matchedVersion: latest.version,
        driftDetected: false,
        compatible: true,
        action: 'MATCHED',
        diffs: [],
        reason: `Payload conforms to registered schema ${latest.version}`,
      };
    }

    // Evaluate compatibility against active CompatibilityMode
    const incompatibleDiffs = structuralDiffs.filter(
      (d) => !d.compatibleWith.includes(this.compatibilityMode),
    );
    const isCompatible = incompatibleDiffs.length === 0;

    if (!isCompatible) {
      return {
        matchedVersion: latest.version,
        driftDetected: true,
        compatible: false,
        action: 'REJECTED_BREAKING',
        diffs,
        reason: `Compatibility violation (${this.compatibilityMode}): ${incompatibleDiffs.map((d) => d.detail).join('; ')}`,
      };
    }

    // Only alias normalization occurred (no new columns or type widening)
    if (structuralDiffs.length === 0) {
      return {
        matchedVersion: latest.version,
        driftDetected: true,
        compatible: true,
        action: 'MATCHED',
        diffs,
        reason: `Alias/envelope drift normalized to ${latest.version}`,
      };
    }

    // Structural additive or widening drift detected and compatible with mode
    if (this.driftPolicy === 'STRICT_REGISTRY') {
      return {
        matchedVersion: latest.version,
        driftDetected: true,
        compatible: false,
        action: 'REJECTED_BREAKING',
        diffs,
        reason: `Strict Registry policy blocked unregistered drift: ${structuralDiffs.map((d) => d.field).join(', ')}`,
      };
    }

    if (this.driftPolicy === 'FLEXIBLE_COERCE') {
      return {
        matchedVersion: latest.version,
        driftDetected: true,
        compatible: true,
        action: 'COERCED_WITH_EXTRA',
        diffs,
        reason: `Coerced compatible drift into ${latest.version} (_extra_attributes)`,
      };
    }

    // AUTO_EVOLVE_COMPATIBLE: register next minor version automatically
    const firmware =
      typeof observed.firmware_version === 'string' ? observed.firmware_version : 'fw-auto';
    const evolved = this.evolveFromDiffs(
      latest,
      structuralDiffs,
      observed,
      firmware,
      'ADDITIVE_COMPATIBLE',
    );

    return {
      matchedVersion: evolved.version,
      driftDetected: true,
      compatible: true,
      action: 'AUTO_EVOLVED',
      newRegisteredVersion: evolved.version,
      diffs,
      reason: `Auto-evolved schema ${latest.version} → ${evolved.version} (${structuralDiffs.map((d) => d.field).join(', ')})`,
    };
  }

  private evolveFromDiffs(
    base: SchemaVersion,
    diffs: SchemaDiffItem[],
    observed: Record<string, unknown>,
    firmware: string,
    evolutionType: SchemaVersion['evolutionType'],
  ): SchemaVersion {
    const nextFields = base.fields.map((f) => ({ ...f }));
    const fieldMap = new Map(nextFields.map((f) => [f.name, f]));

    for (const diff of diffs) {
      if (diff.change === 'ADDED_OPTIONAL' || diff.change === 'ADDED_REQUIRED') {
        if (!fieldMap.has(diff.field)) {
          const inferredType = this.inferFieldType(diff.field, observed[diff.field]);
          const added: SchemaFieldDef = {
            name: diff.field,
            type: inferredType,
            required: false,
            nullable: true,
            description: `Auto-evolved from ${firmware}`,
          };
          nextFields.push(added);
          fieldMap.set(diff.field, added);
        }
      } else if (diff.change === 'TYPE_WIDENED' && diff.newType) {
        const target = fieldMap.get(diff.field);
        if (target) {
          target.type = diff.newType as FieldType;
        }
      }
    }

    const nextNum = this.versions.length + 1;
    const versionStr = `v${nextNum}.0.0`;
    const newVersion: SchemaVersion = {
      version: versionStr,
      versionNumber: nextNum,
      subject: SUBJECT,
      registeredAt: new Date().toISOString(),
      fields: nextFields,
      compatibilityNote: `Evolved under ${this.compatibilityMode} mode: ${diffs.map((d) => d.detail).join('; ')}`,
      evolutionType,
      sourceFirmware: firmware,
    };

    this.versions.push(newVersion);
    return newVersion;
  }

  registerManualSchema(
    fields: SchemaFieldDef[],
    note: string,
    sourceFirmware = 'manual-registry',
    allowBreakingOverride = false,
  ): { ok: boolean; version?: SchemaVersion; diffs: SchemaDiffItem[]; error?: string } {
    const latest = this.getLatestVersion();
    const diffs = this.diffSchemas(latest.fields, fields);
    const incompatible = diffs.filter((d) => !d.compatibleWith.includes(this.compatibilityMode));

    if (incompatible.length > 0 && !allowBreakingOverride) {
      return {
        ok: false,
        diffs,
        error: `Blocked by ${this.compatibilityMode} compatibility: ${incompatible.map((i) => i.detail).join('; ')}`,
      };
    }

    const nextNum = this.versions.length + 1;
    const version: SchemaVersion = {
      version: `v${nextNum}.0.0`,
      versionNumber: nextNum,
      subject: SUBJECT,
      registeredAt: new Date().toISOString(),
      fields: fields.map((f) => ({ ...f })),
      compatibilityNote: note || `Registered manually under ${this.compatibilityMode} compatibility.`,
      evolutionType: incompatible.length > 0 ? 'BREAKING_OVERRIDE' : 'ADDITIVE_COMPATIBLE',
      sourceFirmware,
    };
    this.versions.push(version);
    return { ok: true, version, diffs };
  }
}
