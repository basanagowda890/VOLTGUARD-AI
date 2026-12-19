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
if (typeof globalThis.FormData === 'undefined') {
  globalThis.FormData = class FormDataMock {
    constructor() {
      this.entries = [];
    }
    append(k, v) {
      this.entries.push([k, v]);
    }
  };
}
if (typeof globalThis.Blob === 'undefined') {
  globalThis.Blob = class BlobMock {};
}

const tmpDir = await fs.mkdtemp(path.join(frontendRoot, '.tmp-ds-test-'));
let passed = 0;

try {
  const entryFile = path.join(tmpDir, 'entry.ts');
  await fs.writeFile(
    entryFile,
    `
    export * from '@/services/api';
    export * from '@/services/dataset.service';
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

  const { apiClient, datasetService, ACCESS_TOKEN_STORAGE_KEY } = await import(
    pathToFileURL(outFile).href
  );
  const { AxiosError } = await import('axios');

  async function runTest(name, fn) {
    globalThis.localStorage.clear();
    globalThis.sessionStorage.clear();
    globalThis.localStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, 'valid-jwt-token');
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  }

  const sampleDataset = {
    id: '22222222-2222-2222-2222-222222222222',
    name: 'SGCC Batch A',
    original_filename: 'sgcc_a.csv',
    file_type: 'text/csv',
    file_size: 2048,
    total_consumers: 120,
    total_records: 125,
    status: 'uploaded',
    uploaded_by: '11111111-1111-1111-1111-111111111111',
    uploaded_at: '2026-12-13T12:00:00Z',
    created_at: '2026-12-13T12:00:00Z',
    updated_at: '2026-12-13T12:00:00Z',
    validation_summary: { detected_format: 'sgcc_standard', is_valid_sgcc: true, errors: [] },
    quality_report: { total_records: 125, total_consumers: 120, missing_values: 14 },
    preprocessing_config: { missing_value_strategy: 'keep' },
    preprocessing_summary: {},
    processing_metadata: {},
    columns: [],
  };

  // 1 & 2. CSV upload + upload progress + multipart Bearer auth
  await runTest('CSV upload sends FormData with Bearer JWT and reports upload progress', async () => {
    const progressValues = [];
    apiClient.defaults.adapter = async (config) => {
      assert.equal(config.url, '/datasets/upload');
      assert.equal(config.headers?.Authorization, 'Bearer valid-jwt-token');
      config.onUploadProgress?.({ loaded: 50, total: 100 });
      return { data: sampleDataset, status: 201, statusText: 'Created', headers: {}, config };
    };

    const fakeFile = new Blob(['CONS_NO,FLAG,D1\nC1,0,10'], { type: 'text/csv' });
    const result = await datasetService.uploadDatasetForm(fakeFile, 'SGCC Batch A', (pct) =>
      progressValues.push(pct),
    );
    assert.equal(result.id, sampleDataset.id);
    assert.deepEqual(progressValues, [50, 100]);
  });

  // 3. Validation results
  await runTest('Validation endpoint returns detected SGCC schema diagnostics', async () => {
    apiClient.defaults.adapter = async (config) => {
      assert.equal(config.url, `/datasets/${sampleDataset.id}/validation`);
      return {
        data: {
          dataset_id: sampleDataset.id,
          status: 'uploaded',
          validation_summary: sampleDataset.validation_summary,
          columns: [],
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };

    const res = await datasetService.getValidation(sampleDataset.id);
    assert.equal(res.validation_summary.detected_format, 'sgcc_standard');
  });

  // 4. Processing status & reproducible preprocessing
  await runTest('Process endpoint returns completed status and processed consumer counts', async () => {
    apiClient.defaults.adapter = async (config) => {
      assert.equal(config.url, `/datasets/${sampleDataset.id}/process`);
      return {
        data: {
          dataset_id: sampleDataset.id,
          status: 'completed',
          processed_consumers: 120,
          rejected_records: 5,
          total_processing_time_sec: 0.42,
          preprocessing_config: { missing_value_strategy: 'median' },
          preprocessing_summary: { imputed_cells_count: 14 },
          processing_metadata: { processed_consumers_count: 120 },
          message: 'Processed 120 consumers',
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };

    const res = await datasetService.processDataset(sampleDataset.id, {
      missing_value_strategy: 'median',
      duplicate_strategy: 'keep_first_consumer',
      negative_value_strategy: 'flag_only',
      invalid_numeric_strategy: 'set_missing',
    });
    assert.equal(res.status, 'completed');
    assert.equal(res.processed_consumers, 120);
  });

  // 5. API error handling (401, 403, 404, 413, 422)
  await runTest('API error handling normalizes 401, 403, 404, 413, and 422 responses cleanly', async () => {
    for (const [statusCode, detail] of [
      [401, 'Missing bearer access token.'],
      [403, 'Insufficient permissions. Required role: admin, analyst.'],
      [404, 'Dataset not found.'],
      [413, 'File exceeds maximum upload limit.'],
      [422, 'Uploaded CSV file is malformed.'],
    ]) {
      apiClient.defaults.adapter = async (config) => {
        throw new AxiosError('Err', 'ERR_BAD_REQUEST', config, null, {
          status: statusCode,
          statusText: 'Err',
          headers: {},
          config,
          data: { detail },
        });
      };
      await assert.rejects(
        () => datasetService.getDataset(sampleDataset.id),
        (err) => err instanceof Error && err.message.includes(detail),
      );
    }
  });

  // 6 & 7. Dataset listing & details + consumers
  await runTest('Dataset listing and detail endpoints return paginated items and columns', async () => {
    apiClient.defaults.adapter = async (config) => {
      if (config.url === '/datasets') {
        return {
          data: { items: [sampleDataset], total: 1, limit: 50, offset: 0 },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        };
      }
      if (config.url === `/datasets/${sampleDataset.id}`) {
        return {
          data: sampleDataset,
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        };
      }
      throw new Error(`Unexpected ${config.url}`);
    };

    const list = await datasetService.listDatasets();
    assert.equal(list.total, 1);
    const detail = await datasetService.getDataset(sampleDataset.id);
    assert.equal(detail.original_filename, 'sgcc_a.csv');
  });

  console.log(`All ${passed} frontend dataset tests passed.`);
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true });
}
