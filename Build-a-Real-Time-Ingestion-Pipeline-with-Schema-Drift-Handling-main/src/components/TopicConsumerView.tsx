import { useState } from 'react';
import { Send, Layers, AlertCircle, CheckCircle2 } from 'lucide-react';
import type { PipelineSnapshot } from '../../shared/pipelineTypes.ts';

interface TopicConsumerViewProps {
  snapshot: PipelineSnapshot;
  onInjectPayload: (payload: Record<string, unknown>, profile?: string) => Promise<unknown>;
  onToggleConsumer: (running: boolean) => Promise<void>;
}

const SAMPLE_TEMPLATES: { label: string; payload: Record<string, unknown> }[] = [
  {
    label: 'V1 Standard',
    payload: {
      device_id: 'iot-turbine-01',
      timestamp: new Date().toISOString(),
      firmware_version: 'fw-1.4.2',
      temperature_c: 34.2,
      humidity_pct: 48.0,
      battery_pct: 89,
      status: 'NOMINAL',
    },
  },
  {
    label: 'V2 New Field (Additive)',
    payload: {
      device_id: 'iot-chiller-02',
      timestamp: new Date().toISOString(),
      firmware_version: 'fw-2.3.0',
      temperature_c: 19.4,
      humidity_pct: 41.2,
      battery_pct: 94,
      acoustic_db: 63.4,
      coolant_flow_lpm: 14.8,
      status: 'NOMINAL',
    },
  },
  {
    label: 'V3 Nested + Fahrenheit',
    payload: {
      devId: 'iot-hvac-04',
      recorded_at: Math.floor(Date.now() / 1000),
      firmware_version: 'fw-3.1.0',
      unit: 'F',
      metrics: {
        temp_f: 77.5,
        hum_pct: '46.5',
        vibration: 1.42,
      },
      batt_level: 78,
      status: 'NOMINAL',
    },
  },
  {
    label: 'Breaking Quality Fault',
    payload: {
      device_id: 'iot-pump-03',
      timestamp: new Date().toISOString(),
      firmware_version: 'fw-2.9.9-rc',
      temperature_c: 295.0,
      humidity_pct: 55.0,
      battery_pct: 120,
      status: 'FAULT',
    },
  },
];

export function TopicConsumerView({
  snapshot,
  onInjectPayload,
  onToggleConsumer,
}: TopicConsumerViewProps) {
  const [jsonText, setJsonText] = useState(JSON.stringify(SAMPLE_TEMPLATES[1].payload, null, 2));
  const [injectStatus, setInjectStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [partitionFilter, setPartitionFilter] = useState<number | 'ALL'>('ALL');
  const [submitting, setSubmitting] = useState(false);

  const handleInject = async () => {
    setInjectStatus(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch (err) {
      setInjectStatus({
        ok: false,
        msg: err instanceof Error ? `Invalid JSON syntax: ${err.message}` : 'Invalid JSON',
      });
      return;
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      setInjectStatus({ ok: false, msg: 'Payload must be a top-level JSON object.' });
      return;
    }

    setSubmitting(true);
    try {
      await onInjectPayload(parsed as Record<string, unknown>, 'manual-injector');
      setInjectStatus({ ok: true, msg: 'Published event to topic iot.telemetry.raw.' });
    } catch (err) {
      setInjectStatus({
        ok: false,
        msg: err instanceof Error ? err.message : 'Failed to publish event',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const filteredQueue =
    partitionFilter === 'ALL'
      ? snapshot.queueTail
      : snapshot.queueTail.filter((e) => e.partition === partitionFilter);

  return (
    <div className="space-y-6">
      {/* Partition Offsets & Consumer Group Lag */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Topic Partitions &amp; Consumer Offsets
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Topic <span className="font-mono text-slate-700">iot.telemetry.raw</span> · Consumer Group{' '}
              <span className="font-mono text-slate-700">telemetry-ingestor-cg</span> · Partitioned by{' '}
              <span className="font-mono text-slate-700">hash(device_id)</span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => onToggleConsumer(!snapshot.config.consumerRunning)}
            className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 whitespace-nowrap shrink-0"
          >
            {snapshot.config.consumerRunning
              ? 'Pause Consumer (Simulate Lag)'
              : 'Resume Consumer'}
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-2.5 px-5">Partition</th>
                <th className="py-2.5 px-4 text-right">High Watermark</th>
                <th className="py-2.5 px-4 text-right">Committed Offset</th>
                <th className="py-2.5 px-4 text-right">Consumer Lag</th>
                <th className="py-2.5 px-5 text-right">Last Produced</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {snapshot.partitions.map((p) => (
                <tr key={p.partitionId} className="hover:bg-slate-50/70">
                  <td className="py-3 px-5 font-mono font-medium text-slate-900">
                    partition-{p.partitionId}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                    {p.highWatermark}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                    {p.committedOffset}
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                      p.lag > 5
                        ? 'text-amber-700'
                        : p.lag > 0
                          ? 'text-sky-700'
                          : 'text-emerald-700'
                    }`}
                  >
                    {p.lag}
                  </td>
                  <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-500">
                    {p.lastMessageAt
                      ? new Date(p.lastMessageAt).toLocaleTimeString([], { hour12: false })
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Custom Event Producer + Live Queue Tail */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Custom JSON Event Producer</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Inject any raw IoT JSON payload directly into the message queue to test drift or quality validation.
            </p>

            <div className="flex flex-wrap gap-1.5 mt-3">
              {SAMPLE_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => {
                    setJsonText(
                      JSON.stringify(
                        {
                          ...tpl.payload,
                          ...(typeof tpl.payload.timestamp === 'string'
                            ? { timestamp: new Date().toISOString() }
                            : {}),
                        },
                        null,
                        2,
                      ),
                    );
                    setInjectStatus(null);
                  }}
                  className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 whitespace-nowrap"
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>

          <textarea
            aria-label="Custom JSON payload"
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
            rows={12}
            spellCheck={false}
            className="w-full rounded-lg bg-slate-900 text-slate-100 font-mono text-xs p-3.5 border border-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500"
          />

          {injectStatus && (
            <div
              className={`flex items-center gap-2 text-xs px-3 py-2 rounded-md border ${
                injectStatus.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {injectStatus.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{injectStatus.msg}</span>
            </div>
          )}

          <button
            type="button"
            disabled={submitting}
            onClick={handleInject}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold transition-colors disabled:opacity-60"
          >
            <Send className="w-3.5 h-3.5" />
            Publish Event to Queue
          </button>
        </div>

        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-slate-500" />
              <h2 className="text-sm font-semibold text-slate-900">Topic Tail Stream</h2>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setPartitionFilter('ALL')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  partitionFilter === 'ALL'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All
              </button>
              {snapshot.partitions.map((p) => (
                <button
                  key={p.partitionId}
                  type="button"
                  onClick={() => setPartitionFilter(p.partitionId)}
                  className={`px-2.5 py-1 text-xs font-mono font-medium rounded-md transition-colors ${
                    partitionFilter === p.partitionId
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  P{p.partitionId}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[430px] overflow-y-auto">
            {filteredQueue.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No queued events in this partition yet.
              </div>
            ) : (
              filteredQueue.map((evt) => (
                <div key={evt.id} className="px-5 py-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-slate-900">{evt.key}</span>
                      <span className="text-slate-300">·</span>
                      <span className="font-mono text-slate-500 tabular-nums">
                        partition {evt.partition} · offset {evt.offset}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-500">{evt.firmwareProfile}</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                      {new Date(evt.producedAt).toLocaleTimeString([], { hour12: false })}
                    </span>
                  </div>
                  <pre className="text-[11px] font-mono text-slate-700 bg-slate-50 border border-slate-200/80 rounded px-2.5 py-1.5 overflow-x-auto">
                    {JSON.stringify(evt.payload)}
                  </pre>
                </div>
              ))
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
