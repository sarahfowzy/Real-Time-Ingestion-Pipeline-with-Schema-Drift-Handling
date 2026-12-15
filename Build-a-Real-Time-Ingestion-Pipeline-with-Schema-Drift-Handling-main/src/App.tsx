import { useState } from 'react';
import {
  Activity,
  Database,
  GitBranch,
  Layers,
  Menu,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { FirmwareScenarioId } from '../shared/pipelineTypes.ts';
import { usePipelineStream } from './hooks/usePipelineStream.ts';
import { OverviewView } from './components/OverviewView.tsx';
import { TopicConsumerView } from './components/TopicConsumerView.tsx';
import { SchemaRegistryView } from './components/SchemaRegistryView.tsx';
import { WarehouseSinkView } from './components/WarehouseSinkView.tsx';
import { AlertsDlqView } from './components/AlertsDlqView.tsx';

type NavTab = 'overview' | 'queue' | 'schema' | 'warehouse' | 'alerts';

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof Activity }[] = [
  { id: 'overview', label: 'Overview & Flow', icon: Activity },
  { id: 'queue', label: 'Topic & Consumer', icon: Layers },
  { id: 'schema', label: 'Schema Registry', icon: GitBranch },
  { id: 'warehouse', label: 'Transform & Sink', icon: Database },
  { id: 'alerts', label: 'Alerts & DLQ', icon: ShieldAlert },
];

const SCENARIO_OPTIONS: { value: FirmwareScenarioId; label: string }[] = [
  { value: 'MIXED_FLEET', label: 'Mixed Fleet (Realistic)' },
  { value: 'STEADY_V1', label: 'Steady V1 Baseline' },
  { value: 'ROLLOUT_V2_ADDITIVE', label: 'V2 Additive Rollout' },
  { value: 'DRIFT_V2_TYPE_UNIT', label: 'V2 Unit & Type Drift' },
  { value: 'DRIFT_V3_NESTED_RENAME', label: 'V3 Nested Envelope' },
  { value: 'BREAKING_MALFORMED', label: 'Breaking / Faulty Stream' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const {
    snapshot,
    connected,
    error,
    actionBusy,
    toggleConsumer,
    setProducerConfig,
    triggerScenario,
    injectCustomPayload,
    setSchemaConfig,
    registerSchema,
    setSinkConfig,
    flushSinkNow,
    replayDlq,
    acknowledgeAlert,
    acknowledgeAllAlerts,
    resetPipeline,
  } = usePipelineStream();

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? 'Overview & Flow';
  const unackedCount = snapshot?.metrics.activeUnackedAlerts ?? 0;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-slate-900/40 z-30 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Sidebar (256px) */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-64 bg-white border-r border-slate-200 flex flex-col justify-between transition-transform duration-150 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div>
          <div className="h-14 px-5 border-b border-slate-200 flex items-center justify-between">
            <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
              StreamForge
            </span>
            <button
              type="button"
              aria-label="Close navigation menu"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="p-3 space-y-1" aria-label="Pipeline sections">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {item.id === 'alerts' && unackedCount > 0 && (
                    <span
                      className={`text-xs font-mono tabular-nums ${
                        isActive ? 'text-amber-300' : 'text-amber-700 font-semibold'
                      }`}
                    >
                      {unackedCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Stream Producer Controls */}
        {snapshot && (
          <div className="p-4 border-t border-slate-200 space-y-3.5 bg-slate-50/70">
            <div>
              <label
                htmlFor="producer-scenario"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Edge Stream Profile
              </label>
              <select
                id="producer-scenario"
                value={snapshot.config.activeScenario}
                onChange={(e) =>
                  setProducerConfig(undefined, e.target.value as FirmwareScenarioId)
                }
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500"
              >
                {SCENARIO_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="font-medium text-slate-700">Producer Rate</span>
                <span className="font-mono tabular-nums text-slate-600">
                  {snapshot.config.producerRatePerSec} ev/s
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {[0, 1, 2, 5].map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => setProducerConfig(rate, undefined)}
                    className={`py-1 text-xs font-mono rounded-md border transition-colors ${
                      snapshot.config.producerRatePerSec === rate
                        ? 'bg-sky-600 text-white border-sky-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {rate === 0 ? 'Off' : `${rate}/s`}
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs">
              <span className="text-slate-500">
                {connected ? 'Stream Connected' : 'Reconnecting...'}
              </span>
              <button
                type="button"
                onClick={resetPipeline}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                <RotateCcw className="w-3 h-3" />
                Reset
              </button>
            </div>
          </div>
        )}
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Header Bar (Breadcrumbs + Primary Action) */}
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-md text-slate-600 hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs sm:text-sm truncate">
              <span className="text-slate-400 whitespace-nowrap">Pipelines</span>
              <span className="text-slate-300">/</span>
              <span className="font-mono text-slate-600 hidden sm:inline whitespace-nowrap">
                iot.telemetry.raw
              </span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-semibold text-slate-900 truncate">{activeNavLabel}</span>
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {snapshot && (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => toggleConsumer(!snapshot.config.consumerRunning)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  snapshot.config.consumerRunning
                    ? 'bg-white border border-slate-300 text-slate-800 hover:bg-slate-50'
                    : 'bg-sky-600 text-white hover:bg-sky-700'
                }`}
              >
                {snapshot.config.consumerRunning ? (
                  <>
                    <Pause className="w-3.5 h-3.5" />
                    Pause Consumer
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" />
                    Resume Consumer
                  </>
                )}
              </button>
            )}
          </div>
        </header>

        {/* Main Workspace Viewport */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {error && !snapshot ? (
            <div className="bg-red-50 border border-red-200 rounded-lg p-6 text-sm text-red-900">
              Unable to connect to ingestion pipeline server: {error}
            </div>
          ) : !snapshot ? (
            <div className="space-y-4" aria-label="Loading pipeline state">
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse"
                  />
                ))}
              </div>
              <div className="h-64 bg-white border border-slate-200 rounded-lg animate-pulse" />
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <OverviewView
                  snapshot={snapshot}
                  onTriggerScenario={triggerScenario}
                  onNavigate={setActiveTab}
                />
              )}
              {activeTab === 'queue' && (
                <TopicConsumerView
                  snapshot={snapshot}
                  onInjectPayload={injectCustomPayload}
                  onToggleConsumer={toggleConsumer}
                />
              )}
              {activeTab === 'schema' && (
                <SchemaRegistryView
                  snapshot={snapshot}
                  onSetSchemaConfig={setSchemaConfig}
                  onRegisterSchema={registerSchema}
                />
              )}
              {activeTab === 'warehouse' && (
                <WarehouseSinkView
                  snapshot={snapshot}
                  onSetSinkConfig={setSinkConfig}
                  onFlushNow={flushSinkNow}
                />
              )}
              {activeTab === 'alerts' && (
                <AlertsDlqView
                  snapshot={snapshot}
                  onAckAlert={acknowledgeAlert}
                  onAckAllAlerts={acknowledgeAllAlerts}
                  onReplayDlq={replayDlq}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
