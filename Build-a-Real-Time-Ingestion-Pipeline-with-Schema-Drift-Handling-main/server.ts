import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  CompatibilityMode,
  DriftPolicy,
  FirmwareScenarioId,
  SchemaFieldDef,
} from './shared/pipelineTypes.ts';
import { PipelineEngine } from './server/pipeline/pipelineEngine.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;
  const engine = new PipelineEngine();

  app.use(express.json({ limit: '1mb' }));

  // Full snapshot
  app.get('/api/state', (_req, res) => {
    res.json(engine.getSnapshot());
  });

  // Server-Sent Events real-time pipeline stream
  app.get('/api/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendSnapshot = (data: unknown) => {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    sendSnapshot(engine.getSnapshot());
    const unsubscribe = engine.subscribe(sendSnapshot);

    const keepAlive = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
    });
  });

  // Consumer toggle
  app.post('/api/consumer/toggle', (req, res) => {
    const { running } = req.body as { running?: boolean };
    if (typeof running !== 'boolean') {
      res.status(400).json({ error: 'running boolean is required' });
      return;
    }
    engine.setConsumerRunning(running);
    res.json({ ok: true, running });
  });

  // Producer rate & active scenario
  app.post('/api/producer/config', (req, res) => {
    const { ratePerSec, scenario } = req.body as {
      ratePerSec?: number;
      scenario?: FirmwareScenarioId;
    };
    engine.setProducerConfig(ratePerSec, scenario);
    res.json({ ok: true });
  });

  // Trigger a single scenario burst immediately
  app.post('/api/producer/trigger', (req, res) => {
    const { scenario, count } = req.body as {
      scenario?: FirmwareScenarioId;
      count?: number;
    };
    const targetScenario: FirmwareScenarioId = scenario ?? 'ROLLOUT_V2_ADDITIVE';
    const n = Math.max(1, Math.min(12, count ?? 1));
    const events = [];
    for (let i = 0; i < n; i++) {
      events.push(engine.produceScenarioEvent(targetScenario));
    }
    res.json({ ok: true, count: events.length, events });
  });

  // Inject custom JSON payload into Kafka queue
  app.post('/api/producer/inject', (req, res) => {
    const { payload, profile } = req.body as {
      payload?: Record<string, unknown>;
      profile?: string;
    };
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      res.status(400).json({ error: 'payload must be a JSON object' });
      return;
    }
    const event = engine.produceCustomEvent(payload, profile ?? 'custom-json');
    res.json({ ok: true, event });
  });

  // Schema registry compatibility mode & drift policy
  app.post('/api/schema/config', (req, res) => {
    const { compatibilityMode, driftPolicy } = req.body as {
      compatibilityMode?: CompatibilityMode;
      driftPolicy?: DriftPolicy;
    };
    engine.setSchemaConfig(compatibilityMode, driftPolicy);
    res.json({ ok: true });
  });

  // Register a new schema version manually
  app.post('/api/schema/register', (req, res) => {
    const { fields, note, sourceFirmware, allowBreakingOverride } = req.body as {
      fields?: SchemaFieldDef[];
      note?: string;
      sourceFirmware?: string;
      allowBreakingOverride?: boolean;
    };
    if (!Array.isArray(fields) || fields.length === 0) {
      res.status(400).json({ error: 'fields array is required' });
      return;
    }
    const result = engine.registerManualSchema(
      fields,
      note ?? '',
      sourceFirmware ?? 'manual-registry',
      Boolean(allowBreakingOverride),
    );
    if (!result.ok) {
      res.status(409).json(result);
      return;
    }
    res.json(result);
  });

  // Micro-batch sink config & manual flush
  app.post('/api/sink/config', (req, res) => {
    const { batchSizeThreshold, flushIntervalMs } = req.body as {
      batchSizeThreshold?: number;
      flushIntervalMs?: number;
    };
    engine.setSinkConfig(batchSizeThreshold ?? 8, flushIntervalMs ?? 2500);
    res.json({ ok: true });
  });

  app.post('/api/sink/flush', (_req, res) => {
    engine.flushSinkNow();
    res.json({ ok: true });
  });

  // DLQ replay
  app.post('/api/dlq/replay', (req, res) => {
    const { dlqId, patchedPayload } = req.body as {
      dlqId?: string;
      patchedPayload?: Record<string, unknown>;
    };
    if (!dlqId) {
      res.status(400).json({ error: 'dlqId is required' });
      return;
    }
    const result = engine.replayDlqRecord(dlqId, patchedPayload);
    if (!result.ok) {
      res.status(404).json(result);
      return;
    }
    res.json(result);
  });

  // Alert acknowledgements
  app.post('/api/alerts/:id/ack', (req, res) => {
    engine.acknowledgeAlert(req.params.id);
    res.json({ ok: true });
  });

  app.post('/api/alerts/ack-all', (_req, res) => {
    engine.acknowledgeAllAlerts();
    res.json({ ok: true });
  });

  // Warehouse export
  app.get('/api/warehouse/export', (req, res) => {
    const format = req.query.format === 'ndjson' ? 'ndjson' : 'csv';
    const content = engine.exportWarehouse(format);
    res.setHeader(
      'Content-Type',
      format === 'ndjson' ? 'application/x-ndjson' : 'text/csv; charset=utf-8',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="analytics_telemetry.${format}"`,
    );
    res.send(content);
  });

  // Reset pipeline state
  app.post('/api/reset', (_req, res) => {
    engine.reset();
    res.json({ ok: true });
  });

  const distPath = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distPath);

  if (isProd) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`StreamForge pipeline server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
