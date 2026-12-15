import { useState } from 'react';
import { Database, Download, RefreshCw, Search } from 'lucide-react';
import type { PipelineSnapshot } from '../../shared/pipelineTypes.ts';

interface WarehouseSinkViewProps {
  snapshot: PipelineSnapshot;
  onSetSinkConfig: (batchSizeThreshold: number, flushIntervalMs: number) => Promise<void>;
  onFlushNow: () => Promise<void>;
}

export function WarehouseSinkView({
  snapshot,
  onSetSinkConfig,
  onFlushNow,
}: WarehouseSinkViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [schemaFilter, setSchemaFilter] = useState<string>('ALL');
  const [flushing, setFlushing] = useState(false);

  const { config, sinkBuffer, warehouseColumns, warehouseRecords, batchCommits } = snapshot;
  const fillPct = Math.min(
    100,
    Math.round((sinkBuffer.length / Math.max(1, config.batchSizeThreshold)) * 100),
  );

  const handleFlush = async () => {
    setFlushing(true);
    try {
      await onFlushNow();
    } finally {
      setFlushing(false);
    }
  };

  const filteredRecords = warehouseRecords.filter((r) => {
    if (schemaFilter !== 'ALL' && r.schemaVersion !== schemaFilter) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      r.deviceId.toLowerCase().includes(q) ||
      r.siteId.toLowerCase().includes(q) ||
      r.firmwareVersion.toLowerCase().includes(q) ||
      JSON.stringify(r.extraAttributes).toLowerCase().includes(q)
    );
  });

  const schemaVersionsSeen = Array.from(new Set(warehouseRecords.map((r) => r.schemaVersion)));

  return (
    <div className="space-y-6">
      {/* Micro-Batch Sink Buffer & Controls */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">Micro-Batch Lakehouse Sink</h2>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {sinkBuffer.length} / {config.batchSizeThreshold} buffered
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Target <span className="font-mono text-slate-700">lakehouse.iot.analytics_telemetry</span> · Partitioned by{' '}
              <span className="font-mono text-slate-700">event_date, site_id</span>
            </p>

            <div className="mt-4">
              <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-600 transition-all duration-200"
                  style={{ width: `${fillPct}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500 mt-1.5 font-mono tabular-nums">
                <span>Threshold: {config.batchSizeThreshold} records</span>
                <span>Interval: {config.flushIntervalMs} ms</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Batch Size
              </label>
              <select
                value={config.batchSizeThreshold}
                onChange={(e) =>
                  onSetSinkConfig(Number(e.target.value), config.flushIntervalMs)
                }
                className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 bg-white"
              >
                <option value={4}>4 records</option>
                <option value={8}>8 records</option>
                <option value={15}>15 records</option>
                <option value={25}>25 records</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Flush Interval
              </label>
              <select
                value={config.flushIntervalMs}
                onChange={(e) =>
                  onSetSinkConfig(config.batchSizeThreshold, Number(e.target.value))
                }
                className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 bg-white"
              >
                <option value={1500}>1,500 ms</option>
                <option value={2500}>2,500 ms</option>
                <option value={5000}>5,000 ms</option>
                <option value={10000}>10,000 ms</option>
              </select>
            </div>
          </div>

          <button
            type="button"
            disabled={flushing || sinkBuffer.length === 0}
            onClick={handleFlush}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${flushing ? 'animate-spin' : ''}`} />
            Flush Buffered Micro-Batch Now
          </button>
        </div>

        {/* Batch Commit Ledger */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Recent Lakehouse Batch Commits</h2>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {batchCommits.length} commits
            </span>
          </div>

          <div className="overflow-x-auto max-h-[260px] overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-2 px-4">Batch ID</th>
                  <th className="py-2 px-3">Trigger</th>
                  <th className="py-2 px-3 text-right">Rows</th>
                  <th className="py-2 px-3 text-right">Size</th>
                  <th className="py-2 px-3 text-right">Latency</th>
                  <th className="py-2 px-4">Schemas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {batchCommits.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      Waiting for first micro-batch commit...
                    </td>
                  </tr>
                ) : (
                  batchCommits.map((c) => (
                    <tr key={c.batchId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono font-medium text-slate-900">
                        {c.batchId}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-600">{c.trigger}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                        {c.recordCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                        {(c.bytesWritten / 1024).toFixed(1)} KB
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                        {c.latencyMs} ms
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600">
                        {c.schemaVersions.join(', ')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Evolved Warehouse Table Schema */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Warehouse Table Columns (Schema-on-Write Evolution)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Additive drifted fields evolve nullable columns dynamically without pipeline restarts.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {warehouseColumns.length} active columns
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {warehouseColumns.map((col) => (
            <div
              key={col.name}
              className={`p-2.5 rounded-md border text-xs ${
                col.isDriftColumn
                  ? 'border-indigo-200 bg-indigo-50/50'
                  : 'border-slate-200 bg-slate-50/60'
              }`}
            >
              <p className="font-mono font-semibold text-slate-900 truncate" title={col.name}>
                {col.name}
              </p>
              <p className="font-mono text-[11px] text-slate-500 mt-0.5">
                {col.sqlType} · {col.addedInSchema}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Analytics-Ready Warehouse Records Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-slate-500" />
            <h2 className="text-sm font-semibold text-slate-900">
              Analytics-Ready Telemetry Records
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter device, site, firmware..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-sky-500 w-52"
              />
            </div>

            <select
              value={schemaFilter}
              onChange={(e) => setSchemaFilter(e.target.value)}
              aria-label="Filter by schema version"
              className="px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 bg-white"
            >
              <option value="ALL">All Schemas</option>
              {schemaVersionsSeen.map((ver) => (
                <option key={ver} value={ver}>
                  {ver}
                </option>
              ))}
            </select>

            <a
              href="/api/warehouse/export?format=csv"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </a>
            <a
              href="/api/warehouse/export?format=ndjson"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              NDJSON
            </a>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600 sticky top-0">
                <th className="py-2.5 px-4">Device</th>
                <th className="py-2.5 px-3">Site (Enriched)</th>
                <th className="py-2.5 px-3">Schema</th>
                <th className="py-2.5 px-3 text-right">Temp (°C)</th>
                <th className="py-2.5 px-3 text-right">Hum (%)</th>
                <th className="py-2.5 px-3 text-right">Batt (%)</th>
                <th className="py-2.5 px-3 text-right">Vib (mm/s)</th>
                <th className="py-2.5 px-4">Extra Attributes</th>
                <th className="py-2.5 px-4 text-right">Event UTC</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-500">
                    No committed warehouse records match the current filter.
                  </td>
                </tr>
              ) : (
                filteredRecords.map((rec) => (
                  <tr key={rec.recordId} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono font-medium text-slate-900 whitespace-nowrap">
                      {rec.deviceId}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                      {rec.siteId}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                      {rec.schemaVersion}
                      {rec.driftApplied ? ' · drifted' : ''}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                      {rec.temperatureC !== null ? rec.temperatureC.toFixed(1) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      {rec.humidityPct !== null ? rec.humidityPct.toFixed(1) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      {rec.batteryPct !== null ? rec.batteryPct : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      {rec.vibrationMmS !== null ? rec.vibrationMmS.toFixed(2) : '—'}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 max-w-[200px] truncate">
                      {Object.keys(rec.extraAttributes).length > 0
                        ? JSON.stringify(rec.extraAttributes)
                        : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {new Date(rec.eventTimestamp).toLocaleTimeString([], { hour12: false })}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
