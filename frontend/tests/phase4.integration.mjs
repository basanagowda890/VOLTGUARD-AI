import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import fs from 'node:fs/promises';
import { build } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');

function createStorageMock() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
}

globalThis.localStorage = createStorageMock();
globalThis.sessionStorage = createStorageMock();
globalThis.CustomEvent = class CustomEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.detail = init.detail;
  }
};
globalThis.window = {
  dispatchEvent: () => true,
  addEventListener: () => {},
  removeEventListener: () => {},
};

const tmpDir = await fs.mkdtemp(path.join(frontendRoot, '.tmp-p4-test-'));
let passed = 0;

try {
  const entryFile = path.join(tmpDir, 'entry.ts');
  await fs.writeFile(
    entryFile,
    `
    export * from '@/services/api';
    export * from '@/services/dashboard.service';
    export * from '@/services/consumer.service';
    export * from '@/services/detection.service';
    export * from '@/services/alert.service';
    export * from '@/services/geographic.service';
    export * from '@/services/model.service';
    export * from '@/services/investigation.service';
    export * from '@/services/report.service';
  `,
    'utf-8',
  );

  const outFile = path.join(tmpDir, 'bundle.mjs');
  await build({
    entryPoints: [entryFile],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: outFile,
    alias: { '@': path.join(frontendRoot, 'src') },
    define: { 'import.meta.env.VITE_API_BASE_URL': '"http://127.0.0.1:8001"' },
    packages: 'external',
  });

  const {
    apiClient,
    ACCESS_TOKEN_STORAGE_KEY,
    dashboardService,
    consumerService,
    detectionService,
    alertService,
    geographicService,
    modelService,
    investigationService,
    reportService,
  } = await import(pathToFileURL(outFile).href);
  const { AxiosError } = await import('axios');

  async function runTest(name, fn) {
    globalThis.localStorage.clear();
    globalThis.sessionStorage.clear();
    globalThis.localStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, 'valid-jwt-token');
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  }

  await runTest('dashboardService hits /dashboard/overview and rejects on API error (no fake fallback)', async () => {
    apiClient.defaults.adapter = async (config) => {
      assert.equal(config.url, '/dashboard/overview');
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: {
          summary: { total_consumers: 20, normal_records: 16, suspicious_records: 4, active_early_warnings: 2 },
          recent_datasets: [],
          recent_detection_runs: [],
          consumption_by_dataset: [],
          recent_activity: [],
        },
      };
    };
    const res = await dashboardService.getOverview();
    assert.equal(res.summary.total_consumers, 20);

    apiClient.defaults.adapter = async (config) => {
      throw new AxiosError('Server down', 'ERR_BAD_RESPONSE', config, null, {
        status: 500,
        statusText: 'Error',
        headers: {},
        config,
        data: { detail: 'PostgreSQL error' },
      });
    };
    await assert.rejects(() => dashboardService.getOverview(), /PostgreSQL error/);
  });

  await runTest('detectionService, consumerService & modelService map endpoints accurately', async () => {
    const calls = [];
    apiClient.defaults.adapter = async (config) => {
      calls.push(`${config.method?.toUpperCase()} ${config.url}`);
      return { status: 200, statusText: 'OK', headers: {}, config, data: { items: [], total: 0, models: [], evaluations: [] } };
    };
    await consumerService.listConsumers({ limit: 10, offset: 0 });
    await detectionService.listResults({ limit: 10 });
    await detectionService.predictWithSavedModel({
      dataset_id: 'ds-1',
      model_version_id: 'mv-1',
      risk_threshold: 0.5,
    });
    await modelService.getPerformance();
    assert.deepEqual(calls, [
      'GET /consumers',
      'GET /detection/results',
      'POST /detection/predict',
      'GET /models/performance',
    ]);
  });

  await runTest('geographicService never invents coordinates on empty response', async () => {
    apiClient.defaults.adapter = async (config) => ({
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
      data: { items: [], total: 0, has_genuine_coordinates: false },
    });
    const res = await geographicService.getConsumers();
    assert.equal(res.has_genuine_coordinates, false);
    assert.equal(res.items.length, 0);
  });

  await runTest('alertService, investigationService & reportService execute expected API verbs', async () => {
    const calls = [];
    apiClient.defaults.adapter = async (config) => {
      calls.push(`${config.method?.toUpperCase()} ${config.url}`);
      return { status: 200, statusText: 'OK', headers: {}, config, data: { items: [], total: 0, summary: {} } };
    };
    await alertService.listActiveWarnings();
    await alertService.updateWarningStatus('w-1', 'acknowledged');
    await investigationService.listInvestigations();
    await investigationService.addNote('inv-1', 'Verified check');
    await reportService.listReports();
    await reportService.generateReport({ report_type: 'consumer_results', report_format: 'pdf' });
    assert.deepEqual(calls, [
      'GET /early-warning',
      'PATCH /early-warning/w-1',
      'GET /investigations',
      'POST /investigations/inv-1/notes',
      'GET /reports',
      'POST /reports/generate',
    ]);
  });

  console.log(`\nPhase 4 integration suite passed: ${passed} / ${passed} tests.`);
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true });
}
