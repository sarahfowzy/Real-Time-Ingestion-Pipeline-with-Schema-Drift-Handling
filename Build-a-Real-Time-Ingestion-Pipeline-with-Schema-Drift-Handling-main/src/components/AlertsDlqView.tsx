import { useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, RotateCcw, ShieldAlert } from 'lucide-react';
import type { DeadLetterRecord, PipelineSnapshot } from '../../shared/pipelineTypes.ts';

interface AlertsDlqViewProps {
  snapshot: PipelineSnapshot;
  onAckAlert: (alertId: string) => Promise<void>;
  onAckAllAlerts: () => Promise<void>;
  onReplayDlq: (dlqId: string, patchedPayload?: Record<string, unknown>) => Promise<unknown>;
}

export function AlertsDlqView({
  snapshot,
  onAckAlert,
  onAckAllAlerts,
  onReplayDlq,
}: AlertsDlqViewProps) {
  const [alertFilter, setAlertFilter] = useState<'ALL' | 'UNACKED'>('ALL');
  const [selectedDlqId, setSelectedDlqId] = useState<string | null>(null);
  const [editJson, setEditJson] = useState<string>('');
  const [replayMsg, setReplayMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [replaying, setReplaying] = useState(false);

  const alerts =
    alertFilter === 'UNACKED'
      ? snapshot.alerts.filter((a) => !a.acknowledged)
      : snapshot.alerts;

  const dlqList = snapshot.dlqRecords;
  const activeDlq: DeadLetterRecord | undefined =
    dlqList.find((d) => d.dlqId === selectedDlqId) ?? dlqList[0];

  const handleSelectDlq = (rec: DeadLetterRecord) => {
    setSelectedDlqId(rec.dlqId);
    setEditJson(JSON.stringify(rec.rawPayload, null, 2));
    setReplayMsg(null);
  };

  const editorText =
    selectedDlqId === activeDlq?.dlqId && editJson
      ? editJson
      : activeDlq
        ? JSON.stringify(activeDlq.rawPayload, null, 2)
        : '';

  const handleReplay = async () => {
    if (!activeDlq) return;
    setReplayMsg(null);
    let patched: Record<string, unknown> | undefined;
    try {
      const parsed = JSON.parse(editorText);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        patched = parsed as Record<string, unknown>;
      }
    } catch (err) {
      setReplayMsg({
        ok: false,
        text: err instanceof Error ? `Invalid JSON patch: ${err.message}` : 'Invalid JSON',
      });
      return;
    }

    setReplaying(true);
    try {
      await onReplayDlq(activeDlq.dlqId, patched);
      setReplayMsg({
        ok: true,
        text: `Replayed ${activeDlq.dlqId} back into ingestion pipeline.`,
      });
    } catch (err) {
      setReplayMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Replay failed',
      });
    } finally {
      setReplaying(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Monitoring Alerts Section */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              Schema Drift &amp; Data Quality Alerts
            </h2>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setAlertFilter('ALL')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                  alertFilter === 'ALL'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All ({snapshot.alerts.length})
              </button>
              <button
                type="button"
                onClick={() => setAlertFilter('UNACKED')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                  alertFilter === 'UNACKED'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Active ({snapshot.alerts.filter((a) => !a.acknowledged).length})
              </button>
            </div>

            <button
              type="button"
              onClick={onAckAllAlerts}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 whitespace-nowrap"
            >
              Acknowledge All
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-100 max-h-[300px] overflow-y-auto">
          {alerts.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No active schema or quality alerts.
            </div>
          ) : (
            alerts.map((alert) => (
              <div
                key={alert.alertId}
                className={`px-5 py-3 flex items-start justify-between gap-4 ${
                  alert.acknowledged ? 'opacity-60' : ''
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs">
                    <span
                      className={`font-semibold ${
                        alert.severity === 'CRITICAL'
                          ? 'text-red-700'
                          : alert.severity === 'WARN'
                            ? 'text-amber-700'
                            : 'text-sky-700'
                      }`}
                    >
                      {alert.severity}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="font-semibold text-slate-900">{alert.title}</span>
                    <span className="text-slate-300">·</span>
                    <span className="font-mono text-slate-400 tabular-nums">
                      {new Date(alert.createdAt).toLocaleTimeString([], { hour12: false })}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">{alert.summary}</p>
                </div>

                {!alert.acknowledged ? (
                  <button
                    type="button"
                    onClick={() => onAckAlert(alert.alertId)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700 shrink-0"
                  >
                    <Check className="w-3 h-3" />
                    Acknowledge
                  </button>
                ) : (
                  <span className="text-xs text-slate-400 shrink-0">Acknowledged</span>
                )}
              </div>
            ))
          )}
        </div>
      </section>

      {/* Dead-Letter Queue Inspector & Replay */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Dead-Letter Queue (DLQ)</h2>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {dlqList.filter((d) => !d.replayed).length} pending replay
            </span>
          </div>

          <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
            {dlqList.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Zero rejected events in Dead-Letter Queue.
              </div>
            ) : (
              dlqList.map((item) => {
                const selected = activeDlq?.dlqId === item.dlqId;
                return (
                  <button
                    key={item.dlqId}
                    type="button"
                    onClick={() => handleSelectDlq(item)}
                    className={`w-full text-left px-5 py-3 transition-colors ${
                      selected ? 'bg-amber-50/60' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-semibold text-slate-900">
                        {item.dlqId} · {item.deviceId}
                      </span>
                      <span
                        className={`font-medium ${
                          item.replayed ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {item.replayed ? 'Replayed' : item.errorCode}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1 line-clamp-2">{item.errorMessage}</p>
                    <p className="text-[11px] font-mono text-slate-400 mt-1 tabular-nums">
                      p{item.partition}@{item.offset} · {item.failureCategory}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* DLQ Remediation & Replay Editor */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between space-y-4">
          {activeDlq ? (
            <>
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Inspect, Patch &amp; Replay · {activeDlq.dlqId}
                  </h2>
                  <span className="text-xs font-mono text-red-700">{activeDlq.errorCode}</span>
                </div>
                <div className="p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{activeDlq.errorMessage}</span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Editable Raw Payload (fix malformed values or missing required fields before replaying)
                </label>
                <textarea
                  value={editorText}
                  onChange={(e) => {
                    setSelectedDlqId(activeDlq.dlqId);
                    setEditJson(e.target.value);
                  }}
                  rows={11}
                  spellCheck={false}
                  className="w-full rounded-lg bg-slate-900 text-slate-100 font-mono text-xs p-3.5 border border-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>

              {replayMsg && (
                <div
                  className={`flex items-center gap-2 text-xs px-3 py-2 rounded-md border ${
                    replayMsg.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {replayMsg.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                  )}
                  <span>{replayMsg.text}</span>
                </div>
              )}

              <button
                type="button"
                disabled={replaying}
                onClick={handleReplay}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors disabled:opacity-60"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Replay Payload Into Ingestion Queue
              </button>
            </>
          ) : (
            <div className="p-8 text-center text-sm text-slate-500">
              Select a failed record from the Dead-Letter Queue to inspect and replay it.
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
