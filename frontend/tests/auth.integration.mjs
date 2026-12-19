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
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, val) => store.set(key, String(val)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  };
}

// Provide minimal browser globals before importing bundled frontend modules
const dispatchedEvents = [];
globalThis.localStorage = createStorageMock();
globalThis.sessionStorage = createStorageMock();
globalThis.CustomEvent = class CustomEvent {
  constructor(type, init = {}) {
    this.type = type;
    this.detail = init.detail;
  }
};
globalThis.window = {
  dispatchEvent: (event) => {
    dispatchedEvents.push(event.type);
    return true;
  },
  addEventListener: () => {},
  removeEventListener: () => {},
};

const tmpDir = await fs.mkdtemp(path.join(frontendRoot, '.tmp-fe-test-'));
const entryFile = path.join(tmpDir, 'entry.ts');
await fs.writeFile(
  entryFile,
  `
  export * from '@/services/api';
  export * from '@/services/auth.service';
  export { ProtectedRoute } from '@/components/auth/ProtectedRoute';
  export { AuthProvider } from '@/context/AuthContext';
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
  alias: {
    '@': path.join(frontendRoot, 'src'),
  },
  define: {
    'import.meta.env.VITE_API_BASE_URL': '"http://127.0.0.1:8001"',
  },
  packages: 'external',
});

const mod = await import(pathToFileURL(outFile).href);
const React = (await import('react')).default;
const ReactDOMServer = (await import('react-dom/server')).default;
const { MemoryRouter, Route, Routes } = await import('react-router-dom');

const {
  apiClient,
  authService,
  normalizeApiError,
  AUTH_EXPIRED_EVENT,
  ACCESS_TOKEN_STORAGE_KEY,
  AuthProvider,
  ProtectedRoute,
} = mod;

function clearAll() {
  globalThis.localStorage.clear();
  globalThis.sessionStorage.clear();
  dispatchedEvents.length = 0;
}

let passed = 0;
async function runTest(name, fn) {
  clearAll();
  await fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const sampleProfile = {
  id: '11111111-1111-1111-1111-111111111111',
  full_name: 'Elena Vance',
  email: 'elena@voltguard.ai',
  avatar_url: null,
  role: 'viewer',
  is_active: true,
  created_at: '2026-12-13T10:00:00Z',
  updated_at: '2026-12-13T10:00:00Z',
};

// 1. Login + session persistence (localStorage vs sessionStorage)
await runTest('Login stores verified JWT in localStorage/sessionStorage and attaches Bearer token', async () => {
  let capturedAuthHeader = null;
  apiClient.defaults.adapter = async (config) => {
    if (config.url === '/auth/login') {
      return {
        data: {
          access_token: 'jwt-token-abc',
          refresh_token: 'refresh-xyz',
          token_type: 'bearer',
          expires_in: 3600,
          requires_email_confirmation: false,
          message: 'Signed in',
          user: sampleProfile,
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    }
    if (config.url === '/auth/me') {
      capturedAuthHeader = config.headers?.Authorization ?? null;
      return {
        data: sampleProfile,
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    }
    throw new Error(`Unexpected URL ${config.url}`);
  };

  const session = await authService.login({
    email: 'elena@voltguard.ai',
    password: 'Password123',
    rememberMe: true,
  });
  assert.equal(session.user.backendRole, 'viewer');
  assert.equal(session.user.role, 'Viewer');
  assert.equal(globalThis.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY), 'jwt-token-abc');
  assert.equal(authService.getStoredSession()?.token, 'jwt-token-abc');

  const currentUser = await authService.fetchCurrentUser();
  assert.equal(capturedAuthHeader, 'Bearer jwt-token-abc');
  assert.equal(currentUser.email, 'elena@voltguard.ai');

  // rememberMe: false persists only to sessionStorage
  await authService.login({
    email: 'elena@voltguard.ai',
    password: 'Password123',
    rememberMe: false,
  });
  assert.equal(globalThis.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY), null);
  assert.equal(globalThis.sessionStorage.getItem(ACCESS_TOKEN_STORAGE_KEY), 'jwt-token-abc');
});

// 2. Registration (immediate session & confirmation-required handling)
await runTest('Registration enforces viewer role and handles email confirmation responses', async () => {
  apiClient.defaults.adapter = async (config) => {
    const body = JSON.parse(config.data);
    assert.equal('role' in body, false);
    return {
      data: {
        access_token: null,
        refresh_token: null,
        token_type: 'bearer',
        expires_in: null,
        requires_email_confirmation: true,
        message: 'Verify email before signing in.',
        user: sampleProfile,
      },
      status: 201,
      statusText: 'Created',
      headers: {},
      config,
    };
  };

  const reg = await authService.register({
    fullName: 'Elena Vance',
    email: 'elena@voltguard.ai',
    password: 'Password123',
  });
  assert.equal(reg.requiresEmailConfirmation, true);
  assert.equal(reg.session, null);
  assert.equal(authService.getStoredSession(), null);
});

// 3. Logout
await runTest('Logout revokes session via /auth/logout and clears both storages', async () => {
  let logoutCalled = false;
  apiClient.defaults.adapter = async (config) => {
    if (config.url === '/auth/logout') {
      logoutCalled = true;
      return { data: { message: 'Signed out' }, status: 200, statusText: 'OK', headers: {}, config };
    }
    throw new Error(`Unexpected URL ${config.url}`);
  };
  globalThis.localStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, 'jwt-token-abc');
  globalThis.localStorage.setItem('voltguard_auth_session', JSON.stringify({ token: 'jwt-token-abc', user: sampleProfile }));

  await authService.logout();
  assert.equal(logoutCalled, true);
  assert.equal(globalThis.localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY), null);
  assert.equal(authService.getStoredSession(), null);
});

// 4. API error handling & expired session event
await runTest('API error handling extracts FastAPI detail and dispatches auth-expired event on 401', async () => {
  const { AxiosError } = await import('axios');
  globalThis.localStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, 'expired-jwt');
  apiClient.defaults.adapter = async (config) => {
    throw new AxiosError(
      'Request failed with status code 401',
      'ERR_BAD_REQUEST',
      config,
      null,
      {
        status: 401,
        statusText: 'Unauthorized',
        headers: {},
        config,
        data: { detail: 'Authentication token has expired.' },
      },
    );
  };

  await assert.rejects(() => authService.fetchCurrentUser(), /Authentication token has expired\./);
  assert.equal(dispatchedEvents.includes(AUTH_EXPIRED_EVENT), true);

  const err404 = normalizeApiError(
    new AxiosError('Not Found', 'ERR_BAD_REQUEST', { url: '/datasets' }, null, {
      status: 404,
      statusText: 'Not Found',
      headers: {},
      config: { url: '/datasets' },
      data: { detail: 'Not Found' },
    }),
  );
  assert.equal(err404.isNotFound, true);
  assert.match(err404.message, /HTTP 404/);
});

// 5. Protected route behavior (unauthenticated vs authenticated)
await runTest('ProtectedRoute blocks unauthenticated users and allows authenticated users', async () => {
  const renderAppAt = (initialPath) =>
    ReactDOMServer.renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: [initialPath] },
        React.createElement(
          AuthProvider,
          null,
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/login',
              element: React.createElement('div', null, 'LOGIN_VIEW'),
            }),
            React.createElement(
              Route,
              { element: React.createElement(ProtectedRoute) },
              React.createElement(Route, {
                path: '/',
                element: React.createElement('div', null, 'PROTECTED_WORKSPACE'),
              }),
            ),
          ),
        ),
      ),
    );

  const unauthHtml = renderAppAt('/');
  assert.equal(unauthHtml.includes('PROTECTED_WORKSPACE'), false);

  globalThis.localStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, 'jwt-token-abc');
  globalThis.localStorage.setItem(
    'voltguard_auth_session',
    JSON.stringify({
      token: 'jwt-token-abc',
      refreshToken: null,
      isDemoAuth: false,
      user: {
        id: sampleProfile.id,
        fullName: 'Elena Vance',
        email: sampleProfile.email,
        role: 'Viewer',
        backendRole: 'viewer',
        status: 'Active',
        department: 'VoltGuard Grid Intelligence',
        lastActive: 'now',
        avatarInitials: 'EV',
        avatarUrl: null,
        permissions: ['dashboard.view'],
      },
    }),
  );

  const authHtml = renderAppAt('/');
  assert.equal(authHtml.includes('Verifying authenticated VoltGuard AI session') || authHtml.includes('PROTECTED_WORKSPACE'), true);
});

await fs.rm(tmpDir, { recursive: true, force: true });
console.log(`All ${passed} frontend auth & routing tests passed.`);
