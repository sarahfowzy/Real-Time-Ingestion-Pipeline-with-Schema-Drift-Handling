import { useState } from 'react';
import { GitBranch, Plus, CheckCircle2, AlertTriangle } from 'lucide-react';
import type {
  CompatibilityMode,
  DriftPolicy,
  FieldType,
  PipelineSnapshot,
  SchemaFieldDef,
} from '../../shared/pipelineTypes.ts';

interface SchemaRegistryViewProps {
  snapshot: PipelineSnapshot;
  onSetSchemaConfig: (compatibilityMode?: CompatibilityMode, driftPolicy?: DriftPolicy) => Promise<void>;
  onRegisterSchema: (
    fields: SchemaFieldDef[],
    note: string,
    sourceFirmware: string,
    allowBreakingOverride: boolean,
  ) => Promise<unknown>;
}

const COMPAT_MODES: { value: CompatibilityMode; label: string; desc: string }[] = [
  {
    value: 'BACKWARD',
    label: 'Backward',
    desc: 'New schema reads old data (optional additions & type widening allowed).',
  },
  {
    value: 'FORWARD',
    label: 'Forward',
    desc: 'Old consumers read new data (optional removals or additions allowed).',
  },
  {
    value: 'FULL',
    label: 'Full',
    desc: 'Both backward & forward compatible; only optional additions allowed.',
  },
  {
    value: 'NONE',
    label: 'None',
    desc: 'Disables compatibility gate; permits breaking type or required changes.',
  },
];

const DRIFT_POLICIES: { value: DriftPolicy; label: string; desc: string }[] = [
  {
    value: 'AUTO_EVOLVE_COMPATIBLE',
    label: 'Auto-Evolve Compatible',
    desc: 'Automatically registers new minor schema versions for compatible drift; blocks breaking drift.',
  },
  {
    value: 'STRICT_REGISTRY',
    label: 'Strict Registry',
    desc: 'Rejects any unregistered field or drift to DLQ until explicitly registered.',
  },
  {
    value: 'FLEXIBLE_COERCE',
    label: 'Flexible Coerce',
    desc: 'Captures compatible unknown attributes in extra_attributes without creating new versions.',
  },
];

export function SchemaRegistryView({
  snapshot,
  onSetSchemaConfig,
  onRegisterSchema,
}: SchemaRegistryViewProps) {
  const versions = snapshot.schemas;
  const [selectedVer, setSelectedVer] = useState<string>(
    versions[versions.length - 1]?.version ?? 'v1.0.0',
  );

  // Manual schema evolution builder state
  const [newFieldName, setNewFieldName] = useState('');
  const [newFieldType, setNewFieldType] = useState<FieldType>('number');
  const [newFieldRequired, setNewFieldRequired] = useState(false);
  const [newFieldNote, setNewFieldNote] = useState('');
  const [registerFeedback, setRegisterFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const activeSchema =
    versions.find((v) => v.version === selectedVer) ?? versions[versions.length - 1];
  const prevIndex = versions.findIndex((v) => v.version === activeSchema?.version) - 1;
  const prevSchema = prevIndex >= 0 ? versions[prevIndex] : null;
  const prevFieldMap = new Map((prevSchema?.fields ?? []).map((f) => [f.name, f]));

  const handleRegisterField = async (allowBreakingOverride = false) => {
    setRegisterFeedback(null);
    const cleaned = newFieldName.trim().replace(/\s+/g, '_').toLowerCase();
    if (!cleaned) {
      setRegisterFeedback({ ok: false, msg: 'Enter a valid field name (e.g. coolant_pressure_bar).' });
      return;
    }

    const latest = versions[versions.length - 1];
    if (latest.fields.some((f) => f.name === cleaned)) {
      setRegisterFeedback({ ok: false, msg: `Field '${cleaned}' already exists in ${latest.version}.` });
      return;
    }

    const nextFields: SchemaFieldDef[] = [
      ...latest.fields,
      {
        name: cleaned,
        type: newFieldType,
        required: newFieldRequired,
        nullable: !newFieldRequired,
        description: newFieldNote.trim() || 'Registered via Schema Registry console',
      },
    ];

    setSaving(true);
    try {
      await onRegisterSchema(
        nextFields,
        newFieldNote.trim() || `Added field '${cleaned}' (${newFieldType})`,
        'console-registry',
        allowBreakingOverride,
      );
      setNewFieldName('');
      setNewFieldNote('');
      setNewFieldRequired(false);
      setRegisterFeedback({
        ok: true,
        msg: `Registered new schema version with field '${cleaned}'.`,
      });
    } catch (err) {
      setRegisterFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Schema registration failed',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Governance Policy Controls */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900">Compatibility Mode</h2>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Controls how incoming schema mutations are validated against subject{' '}
            <span className="font-mono text-slate-700">iot.telemetry-value</span>.
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
            {COMPAT_MODES.map((m) => {
              const active = snapshot.config.compatibilityMode === m.value;
              return (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => onSetSchemaConfig(m.value, undefined)}
                  className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-slate-600">
            {COMPAT_MODES.find((m) => m.value === snapshot.config.compatibilityMode)?.desc}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-base font-semibold text-slate-900">Schema Drift Handling Strategy</h2>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Determines consumer action when valid JSON telemetry introduces unregistered attributes.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-3">
            {DRIFT_POLICIES.map((p) => {
              const active = snapshot.config.driftPolicy === p.value;
              return (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => onSetSchemaConfig(undefined, p.value)}
                  className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap truncate ${
                    active
                      ? 'bg-sky-600 text-white border-sky-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-slate-600">
            {DRIFT_POLICIES.find((p) => p.value === snapshot.config.driftPolicy)?.desc}
          </p>
        </div>
      </section>

      {/* Version Timeline + Field Matrix */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-4 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <GitBranch className="w-4 h-4 text-slate-500" />
              <h2 className="text-sm font-semibold text-slate-900">Schema Version History</h2>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {versions.length} versions
            </span>
          </div>

          <div className="divide-y divide-slate-100 max-h-[460px] overflow-y-auto">
            {[...versions].reverse().map((v) => {
              const isSelected = activeSchema?.version === v.version;
              return (
                <button
                  key={v.version}
                  type="button"
                  onClick={() => setSelectedVer(v.version)}
                  className={`w-full text-left px-5 py-3.5 transition-colors ${
                    isSelected ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-semibold text-slate-900">
                      {v.version}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                      {v.fields.length} fields
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1 line-clamp-2">{v.compatibilityNote}</p>
                  <p className="text-[11px] text-slate-400 mt-1.5 font-mono">
                    {v.sourceFirmware} · {v.evolutionType}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Schema Field Contract & Diff */}
        <div className="xl:col-span-8 space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Contract Definition · {activeSchema?.version}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {prevSchema
                    ? `Comparing changes relative to ${prevSchema.version}`
                    : 'Baseline contract'}
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500">
                {activeSchema?.subject}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                    <th className="py-2.5 px-5">Field Name</th>
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4">Constraint</th>
                    <th className="py-2.5 px-5">Evolution Diff</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {activeSchema?.fields.map((field) => {
                    const prev = prevFieldMap.get(field.name);
                    const isNew = prevSchema !== null && !prev;
                    const isWidened = prev && prev.type !== field.type;
                    return (
                      <tr key={field.name} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-5 font-mono font-medium text-slate-900">
                          {field.name}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-700">{field.type}</td>
                        <td className="py-2.5 px-4 text-slate-600">
                          {field.required ? 'REQUIRED' : 'OPTIONAL · NULLABLE'}
                        </td>
                        <td className="py-2.5 px-5">
                          {isNew ? (
                            <span className="font-mono text-indigo-700 font-medium">
                              ADDED in {activeSchema.version}
                            </span>
                          ) : isWidened ? (
                            <span className="font-mono text-amber-700 font-medium">
                              WIDENED {prev?.type} → {field.type}
                            </span>
                          ) : (
                            <span className="text-slate-400">Unchanged</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Manual Schema Evolution Registration Form */}
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="text-sm font-semibold text-slate-900">
              Evolve &amp; Register New Schema Field
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 mb-4">
              Test compatibility rules by proposing a new field onto the latest schema ({versions[versions.length - 1]?.version}).
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-4">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Field Name
                </label>
                <input
                  type="text"
                  value={newFieldName}
                  onChange={(e) => setNewFieldName(e.target.value)}
                  placeholder="e.g. rotor_rpm"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Data Type
                </label>
                <select
                  value={newFieldType}
                  onChange={(e) => setNewFieldType(e.target.value as FieldType)}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                >
                  <option value="number">number</option>
                  <option value="integer">integer</option>
                  <option value="string">string</option>
                  <option value="boolean">boolean</option>
                </select>
              </div>

              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Constraint
                </label>
                <button
                  type="button"
                  onClick={() => setNewFieldRequired((r) => !r)}
                  className={`w-full px-3 py-2 text-xs font-medium rounded-lg border text-left ${
                    newFieldRequired
                      ? 'border-amber-300 bg-amber-50 text-amber-900'
                      : 'border-slate-300 bg-white text-slate-700'
                  }`}
                >
                  {newFieldRequired ? 'Required (Breaking in Backward)' : 'Optional (Nullable)'}
                </button>
              </div>

              <div className="sm:col-span-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleRegisterField(false)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Register
                </button>
              </div>
            </div>

            <div className="mt-3">
              <input
                type="text"
                value={newFieldNote}
                onChange={(e) => setNewFieldNote(e.target.value)}
                placeholder="Optional release note (e.g. Added RPM telemetry for Gen-3 turbines)"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            {registerFeedback && (
              <div
                className={`mt-3 flex flex-wrap items-center justify-between gap-2 text-xs px-3 py-2 rounded-md border ${
                  registerFeedback.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                <span className="flex items-center gap-2">
                  {registerFeedback.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                  )}
                  {registerFeedback.msg}
                </span>
                {!registerFeedback.ok && newFieldRequired && (
                  <button
                    type="button"
                    onClick={() => handleRegisterField(true)}
                    className="text-xs font-semibold underline text-red-900 hover:text-red-950"
                  >
                    Force Breaking Override
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
