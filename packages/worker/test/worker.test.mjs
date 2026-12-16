// Runs the real Worker against a throwaway local D1 database.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { unstable_dev } from 'wrangler';

const KEY = 'test-admin-key';
const EMAIL = 'person@example.com';
const dir = mkdtempSync(join(tmpdir(), 'worker-test-'));
let worker;

const start = (ADMIN_KEY) =>
  unstable_dev('src/index.ts', {
    config: 'wrangler.toml',
    vars: { ADMIN_KEY },
    persistTo: dir,
    logLevel: 'error',
    experimental: { disableExperimentalWarning: true },
  });

async function call(method, email, { key = KEY, target = worker } = {}) {
  const post = method === 'POST';
  const response = await target.fetch(
    post ? '/users' : `/users?email=${encodeURIComponent(email)}`,
    {
      method,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: post ? JSON.stringify({ email }) : undefined,
    },
  );
  return { status: response.status, body: await response.json() };
}

before(async () => {
  execSync(`npx wrangler d1 migrations apply DB --local --persist-to "${dir}"`, {
    env: { ...process.env, CI: '1' },
    stdio: 'pipe',
  });
  worker = await start(KEY);
});

after(async () => {
  await worker?.stop();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('register, search, delete', async () => {
  const created = await call('POST', '  Person@Example.com ');
  assert.equal(created.status, 201);
  assert.equal(created.body.user.email, EMAIL);
  assert.match(created.body.user.code, /^[A-HJ-NP-Z2-9]{8}$/);

  const found = await call('GET', 'PERSON@example.com');
  assert.equal(found.status, 200);
  assert.deepEqual(found.body.user, created.body.user);

  // Registering again must not replace the existing code.
  assert.equal((await call('POST', EMAIL)).status, 409);
  assert.equal((await call('GET', EMAIL)).body.user.code, created.body.user.code);

  assert.equal((await call('DELETE', EMAIL)).status, 200);
  assert.equal((await call('GET', EMAIL)).status, 404);
  assert.equal((await call('DELETE', EMAIL)).status, 404);
});

test('emails containing + survive the query string', async () => {
  assert.equal((await call('POST', 'a+b@example.com')).status, 201);
  assert.equal((await call('GET', 'a+b@example.com')).status, 200);
});

test('rejects invalid emails', async () => {
  for (const method of ['POST', 'GET', 'DELETE']) {
    assert.equal((await call(method, 'not-an-email')).status, 400);
  }
});

test('rejects a wrong key on every operation', async () => {
  for (const method of ['POST', 'GET', 'DELETE']) {
    assert.equal((await call(method, EMAIL, { key: 'wrong' })).status, 401);
  }
});

test('stays locked while the key is still the placeholder', async () => {
  const placeholder = 'REPLACE_WITH_LONG_RANDOM_KEY';
  const unconfigured = await start(placeholder);
  try {
    const result = await call('GET', EMAIL, { key: placeholder, target: unconfigured });
    assert.equal(result.status, 401);
  } finally {
    await unconfigured.stop();
  }
});
