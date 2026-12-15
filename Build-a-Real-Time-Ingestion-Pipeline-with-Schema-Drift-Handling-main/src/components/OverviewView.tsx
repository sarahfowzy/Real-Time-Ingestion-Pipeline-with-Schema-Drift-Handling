import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Database,
  FileCode2,
  GitBranch,
  Layers,
  Send,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type {
  FirmwareScenarioId,
  PipelineSnapshot,
  ProcessedEventTrace,
} from '../../shared/pipelineTypes.ts';

interface OverviewViewProps {
  snapshot: PipelineSnapshot;
  onTriggerScenario: (scenario: FirmwareScenarioId, count?: number) => Promise<void>;
  onNavigate: (tab: 'overview' | 'queue' | 'schema' | 'warehouse' | 'alerts') => void;
}

const DRIFT_ACTIONS: {
  id: FirmwareScenarioId;
  label: string;
  caption: string;
  count: number;
}[] = [
  {
    id: 'STEADY_V1',
    label: 'Emit V1 Baseline',
    caption: 'fw-1.4.2 standard telemetry',
    count: 3,
  },
  {
    id: 'ROLLOUT_V2_ADDITIVE',
    label: 'Push V2 Additive',
    caption: 'Adds vibration & pressure fields',
    count: 2,
  },
  {
    id: 'DRIFT_V2_TYPE_UNIT',
    label: 'Inject Unit & Type Drift',
    caption: 'Fahrenheit + string numbers + epoch',
    count: 2,
  },
  {
    id: 'DRIFT_V3_NESTED_RENAME',
    label: 'Push V3 Nested Envelope',
    caption: 'Nested metrics + renamed devId',
    count: 2,
  },
  {
    id: 'BREAKING_MALFORMED',
    label: 'Simulate Breaking Fault',
    caption: 'Bad types, out-of-range, missing key',
    count: 1,
  },
];

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function OverviewView({ snapshot, onTriggerScenario, onNavigate }: OverviewViewProps) {
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);
  const [triggeringId, setTriggeringId] = useState<string | null>(null);

  const traces = snapshot.recentTraces;
  const activeTrace: ProcessedEventTrace | undefined =
    traces.find((t) => t.event.id === selectedTraceId) ?? traces[0];

  const latestSchema = snapshot.schemas[snapshot.schemas.length - 1];
  const { metrics, config, throughputHistory } = snapshot;

  // Build crisp SVG sparkline path for throughput
  const chartWidth = 520;
  const chartHeight = 110;
  const points = throughputHistory.slice(-30);
  const maxVal = Math.max(
    4,
    ...points.map((p) => p.ingested + p.evolved + p.dlq),
  );

  const ingestedPath = points
    .map((p, idx) => {
      const x = points.length > 1 ? (idx / (points.length - 1)) * chartWidth : 0;
      const y = chartHeight - (p.ingested / maxVal) * (chartHeight - 16) - 8;
      return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(' ');

  const areaPath =
    points.length > 1
      ? `${ingestedPath} L ${chartWidth} ${chartHeight} L 0 ${chartHeight} Z`
      : '';

  const handleTrigger = async (id: FirmwareScenarioId, count: number) => {
    setTriggeringId(id);
    try {
      await onTriggerScenario(id, count);
    } finally {
      setTriggeringId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <section aria-label="Pipeline metrics" className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Throughput</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {metrics.eventsPerSec}
            <span className="text-xs font-normal text-slate-500 ml-1">ev/s</span>
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {metrics.totalConsumed} processed · {metrics.consumerLagTotal} lag
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Active Schema</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {latestSchema?.version ?? 'v1.0.0'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {config.compatibilityMode} · {snapshot.schemas.length} versions
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Schema Drift Handled</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {metrics.totalDriftEvents}
          </p>
          <p className="mt-1 text-xs text-emerald-700 font-mono tabular-nums">
            {metrics.totalSchemaEvolutions} auto-evolutions
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Warehouse Committed</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {metrics.totalCommitted}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {snapshot.batchCommits.length} batches · {metrics.avgSinkLatencyMs}ms avg
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Dead-Letter Queue</p>
          <p
            className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
              metrics.totalDlq > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {metrics.totalDlq}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {metrics.dqFailureRatePct}% failure · {metrics.activeUnackedAlerts} alerts
          </p>
        </div>
      </section>

      {/* End-to-End Streaming Topology + Throughput Chart */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-4 mb-5">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Streaming Ingestion Topology</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Partitioned queue → Registry validation → Field normalization → Micro-batch lakehouse sink
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500 whitespace-nowrap">
              {config.consumerRunning ? 'Consumer Active' : 'Consumer Paused'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-stretch">
            <button
              type="button"
              onClick={() => onNavigate('queue')}
              className="text-left p-3.5 rounded-lg border border-slate-200 hover:border-sky-400 hover:bg-sky-50/40 transition-colors flex flex-col justify-between"
            >
              <div className="flex items-center justify-between text-slate-600 mb-2">
                <Layers className="w-4 h-4 text-sky-600" />
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-900">1. Message Queue</p>
                <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                  {snapshot.partitions.length} partitions · lag {metrics.consumerLagTotal}
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('schema')}
              className="text-left p-3.5 rounded-lg border border-slate-200 hover:border-sky-400 hover:bg-sky-50/40 transition-colors flex flex-col justify-between"
            >
              <div className="flex items-center justify-between text-slate-600 mb-2">
                <GitBranch className="w-4 h-4 text-indigo-600" />
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-900">2. Schema Registry</p>
                <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                  {latestSchema?.version} · {config.compatibilityMode}
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('warehouse')}
              className="text-left p-3.5 rounded-lg border border-slate-200 hover:border-sky-400 hover:bg-sky-50/40 transition-colors flex flex-col justify-between"
            >
              <div className="flex items-center justify-between text-slate-600 mb-2">
                <Database className="w-4 h-4 text-emerald-600" />
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-900">3. Lakehouse Sink</p>
                <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                  {snapshot.sinkBuffer.length}/{config.batchSizeThreshold} buffer · {snapshot.warehouseColumns.length} cols
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('alerts')}
              className="text-left p-3.5 rounded-lg border border-slate-200 hover:border-amber-400 hover:bg-amber-50/40 transition-colors flex flex-col justify-between"
            >
              <div className="flex items-center justify-between text-slate-600 mb-2">
                <ShieldAlert className="w-4 h-4 text-amber-600" />
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-900">4. DLQ & Alerts</p>
                <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                  {snapshot.dlqRecords.filter((d) => !d.replayed).length} pending · {metrics.activeUnackedAlerts} unacked
                </p>
              </div>
            </button>
          </div>
        </div>

        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-4 mb-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Ingestion Rate (30s Window)</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Valid records ingested per second vs schema evolution &amp; DLQ spikes
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-600">
              Peak {maxVal} ev/s
            </span>
          </div>

          <div className="w-full overflow-hidden">
            <svg
              viewBox={`0 0 ${chartWidth} ${chartHeight}`}
              className="w-full h-28 overflow-visible"
              role="img"
              aria-label="Real-time ingestion throughput sparkline"
            >
              <defs>
                <linearGradient id="ingestGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0284c7" stopOpacity="0.18" />
                  <stop offset="100%" stopColor="#0284c7" stopOpacity="0.01" />
                </linearGradient>
              </defs>
              <line
                x1="0"
                y1={chartHeight - 8}
                x2={chartWidth}
                y2={chartHeight - 8}
                stroke="#e2e8f0"
                strokeWidth="1"
              />
              {areaPath && <path d={areaPath} fill="url(#ingestGradient)" />}
              {ingestedPath && (
                <path
                  d={ingestedPath}
                  fill="none"
                  stroke="#0284c7"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}
              {points.map((p, idx) => {
                const x = points.length > 1 ? (idx / (points.length - 1)) * chartWidth : 0;
                if (p.dlq > 0) {
                  return (
                    <circle
                      key={`dlq-${idx}`}
                      cx={x}
                      cy={12}
                      r={3.5}
                      fill="#dc2626"
                    />
                  );
                }
                if (p.evolved > 0) {
                  return (
                    <circle
                      key={`ev-${idx}`}
                      cx={x}
                      cy={20}
                      r={3.5}
                      fill="#4f46e5"
                    />
                  );
                }
                return null;
              })}
            </svg>
          </div>

          <div className="flex items-center gap-5 text-xs text-slate-600 pt-2 border-t border-slate-100">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-0.5 bg-sky-600 inline-block" /> Valid Ingested
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-indigo-600 inline-block" /> Schema Evolved
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-red-600 inline-block" /> DLQ Rejection
            </span>
          </div>
        </div>
      </section>

      {/* Firmware Rollout & Drift Simulation Bar */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Simulate Firmware &amp; Schema Drift Events</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Publish real telemetry batches into the Kafka queue to test schema compatibility, normalization, and quality gates.
            </p>
          </div>
          <span className="text-xs text-slate-500">
            Policy: <strong className="font-medium text-slate-800">{config.driftPolicy}</strong>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {DRIFT_ACTIONS.map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={triggeringId === item.id}
              onClick={() => handleTrigger(item.id, item.count)}
              className="text-left px-3.5 py-3 rounded-lg border border-slate-200 hover:border-slate-400 hover:bg-slate-50 active:bg-slate-100 transition-colors disabled:opacity-60"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-900 whitespace-nowrap truncate">
                  {item.label}
                </span>
                <Send className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </div>
              <p className="text-xs text-slate-500 mt-1 line-clamp-1">{item.caption}</p>
            </button>
          ))}
        </div>
      </section>

      {/* Live Stream & Transformation Lineage Inspector */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-6 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Recent Consumed Events</h2>
              <p className="text-xs text-slate-500">Select an event to inspect schema diff and transformation steps</p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {traces.length} traced
            </span>
          </div>

          <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
            {traces.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Waiting for telemetry events from topic partitions...
              </div>
            ) : (
              traces.map((trace) => {
                const isSelected = activeTrace?.event.id === trace.event.id;
                const isDlq = trace.outcome === 'DLQ_ROUTED';
                const isEvolved = trace.schemaCheck.action === 'AUTO_EVOLVED';
                return (
                  <button
                    key={trace.event.id}
                    type="button"
                    onClick={() => setSelectedTraceId(trace.event.id)}
                    className={`w-full text-left px-5 py-3 transition-colors flex items-center justify-between gap-4 ${
                      isSelected ? 'bg-sky-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-mono font-semibold text-slate-900">
                          {trace.event.key}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono text-slate-500 tabular-nums">
                          p{trace.event.partition}@{trace.event.offset}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="text-slate-500 truncate">{trace.event.firmwareProfile}</span>
                      </div>
                      <p className="text-xs text-slate-500 mt-1 truncate">
                        {trace.schemaCheck.reason}
                      </p>
                    </div>

                    <div className="shrink-0 text-right">
                      <div className="flex items-center justify-end gap-1.5 text-xs font-medium">
                        {isDlq ? (
                          <>
                            <AlertTriangle className="w-3.5 h-3.5 text-red-600" />
                            <span className="text-red-700">DLQ</span>
                          </>
                        ) : isEvolved ? (
                          <>
                            <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                            <span className="text-indigo-700">{trace.schemaCheck.matchedVersion}</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            <span className="text-emerald-700">{trace.schemaCheck.matchedVersion}</span>
                          </>
                        )}
                      </div>
                      <p className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                        {formatTime(trace.processedAt)}
                      </p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Transformation Inspector */}
        <div className="xl:col-span-6 bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-slate-500" />
              <h2 className="text-sm font-semibold text-slate-900">Payload &amp; Transformation Trace</h2>
            </div>
            {activeTrace && (
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                {activeTrace.event.id}
              </span>
            )}
          </div>

          {activeTrace ? (
            <div className="p-5 space-y-4 overflow-y-auto max-h-[420px]">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <p className="text-xs font-medium text-slate-700 mb-1.5">
                    Raw Queue JSON (Kafka Payload)
                  </p>
                  <pre className="bg-slate-900 text-slate-100 rounded-md p-3 text-xs font-mono overflow-x-auto leading-relaxed">
                    {JSON.stringify(activeTrace.event.payload, null, 2)}
                  </pre>
                </div>

                <div>
                  <p className="text-xs font-medium text-slate-700 mb-1.5">
                    {activeTrace.normalized
                      ? 'Normalized & Enriched Record'
                      : 'Rejection Diagnostics'}
                  </p>
                  {activeTrace.normalized ? (
                    <pre className="bg-slate-900 text-emerald-200 rounded-md p-3 text-xs font-mono overflow-x-auto leading-relaxed">
                      {JSON.stringify(
                        {
                          device_id: activeTrace.normalized.deviceId,
                          event_timestamp: activeTrace.normalized.eventTimestamp,
                          schema_version: activeTrace.normalized.schemaVersion,
                          temperature_c: activeTrace.normalized.temperatureC,
                          humidity_pct: activeTrace.normalized.humidityPct,
                          battery_pct: activeTrace.normalized.batteryPct,
                          vibration_mm_s: activeTrace.normalized.vibrationMmS,
                          pressure_kpa: activeTrace.normalized.pressureKpa,
                          site_id: activeTrace.normalized.siteId,
                          criticality_tier: activeTrace.normalized.criticalityTier,
                          extra_attributes: activeTrace.normalized.extraAttributes,
                        },
                        null,
                        2,
                      )}
                    </pre>
                  ) : (
                    <div className="bg-red-50 border border-red-200 rounded-md p-3 text-xs text-red-900 space-y-1.5">
                      <p className="font-mono font-semibold">
                        {activeTrace.dlqRecord?.errorCode}
                      </p>
                      <p>{activeTrace.dlqRecord?.errorMessage}</p>
                      <button
                        type="button"
                        onClick={() => onNavigate('alerts')}
                        className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-red-800 underline hover:text-red-950"
                      >
                        Inspect &amp; Replay in Dead-Letter Queue
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {activeTrace.schemaCheck.diffs.length > 0 && (
                <div className="pt-3 border-t border-slate-100">
                  <p className="text-xs font-medium text-slate-700 mb-2">
                    Schema Drift Analysis ({activeTrace.schemaCheck.action})
                  </p>
                  <ul className="space-y-1.5">
                    {activeTrace.schemaCheck.diffs.map((d, i) => (
                      <li
                        key={`${d.field}-${i}`}
                        className="text-xs text-slate-600 flex items-start gap-2"
                      >
                        <span className="font-mono text-indigo-700 shrink-0">{d.change}</span>
                        <span className="text-slate-300">·</span>
                        <span>{d.detail}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {activeTrace.normalized && activeTrace.normalized.transformSteps.length > 0 && (
                <div className="pt-3 border-t border-slate-100">
                  <p className="text-xs font-medium text-slate-700 mb-2">
                    Applied Transformation &amp; Enrichment Steps
                  </p>
                  <ul className="space-y-1.5">
                    {activeTrace.normalized.transformSteps.map((step, idx) => (
                      <li
                        key={`${step.field}-${idx}`}
                        className="text-xs text-slate-600 flex items-start gap-2"
                      >
                        <span className="font-mono text-slate-800 shrink-0">{step.stage}</span>
                        <span className="text-slate-300">·</span>
                        <span>{step.detail}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <div className="p-8 text-center text-sm text-slate-500">
              No processed event selected.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
