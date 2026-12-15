import { useCallback, useEffect, useState } from 'react';
import type {
  CompatibilityMode,
  DriftPolicy,
  FirmwareScenarioId,
  PipelineSnapshot,
  SchemaFieldDef,
} from '../../shared/pipelineTypes.ts';

async function postJson<T = unknown>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function usePipelineStream() {
  const [snapshot, setSnapshot] = useState<PipelineSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  useEffect(() => {
    let active = true;
    let eventSource: EventSource | null = null;

    // Initial fast fetch
    fetch('/api/state')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data: PipelineSnapshot) => {
        if (active) {
          setSnapshot(data);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to load pipeline state');
        }
      });

    // Live SSE subscription
    eventSource = new EventSource('/api/stream');
    eventSource.onopen = () => {
      if (active) {
        setConnected(true);
        setError(null);
      }
    };
    eventSource.onmessage = (msg) => {
      if (!active) return;
      try {
        const parsed = JSON.parse(msg.data) as PipelineSnapshot;
        setSnapshot(parsed);
        setConnected(true);
      } catch {
        // Ignore malformed SSE frame
      }
    };
    eventSource.onerror = () => {
      if (active) {
        setConnected(false);
      }
    };

    return () => {
      active = false;
      eventSource?.close();
    };
  }, []);

  const toggleConsumer = useCallback(async (running: boolean) => {
    setActionBusy(true);
    try {
      await postJson('/api/consumer/toggle', { running });
    } finally {
      setActionBusy(false);
    }
  }, []);

  const setProducerConfig = useCallback(
    async (ratePerSec?: number, scenario?: FirmwareScenarioId) => {
      await postJson('/api/producer/config', { ratePerSec, scenario });
    },
    [],
  );

  const triggerScenario = useCallback(async (scenario: FirmwareScenarioId, count = 1) => {
    await postJson('/api/producer/trigger', { scenario, count });
  }, []);

  const injectCustomPayload = useCallback(
    async (payload: Record<string, unknown>, profile?: string) => {
      return postJson('/api/producer/inject', { payload, profile });
    },
    [],
  );

  const setSchemaConfig = useCallback(
    async (compatibilityMode?: CompatibilityMode, driftPolicy?: DriftPolicy) => {
      await postJson('/api/schema/config', { compatibilityMode, driftPolicy });
    },
    [],
  );

  const registerSchema = useCallback(
    async (
      fields: SchemaFieldDef[],
      note: string,
      sourceFirmware: string,
      allowBreakingOverride = false,
    ) => {
      return postJson('/api/schema/register', {
        fields,
        note,
        sourceFirmware,
        allowBreakingOverride,
      });
    },
    [],
  );

  const setSinkConfig = useCallback(async (batchSizeThreshold: number, flushIntervalMs: number) => {
    await postJson('/api/sink/config', { batchSizeThreshold, flushIntervalMs });
  }, []);

  const flushSinkNow = useCallback(async () => {
    await postJson('/api/sink/flush', {});
  }, []);

  const replayDlq = useCallback(
    async (dlqId: string, patchedPayload?: Record<string, unknown>) => {
      return postJson('/api/dlq/replay', { dlqId, patchedPayload });
    },
    [],
  );

  const acknowledgeAlert = useCallback(async (alertId: string) => {
    await postJson(`/api/alerts/${encodeURIComponent(alertId)}/ack`, {});
  }, []);

  const acknowledgeAllAlerts = useCallback(async () => {
    await postJson('/api/alerts/ack-all', {});
  }, []);

  const resetPipeline = useCallback(async () => {
    await postJson('/api/reset', {});
  }, []);

  return {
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
  };
}
