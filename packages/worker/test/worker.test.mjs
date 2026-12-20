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

async function post(path, body) {
  const response = await worker.fetch(path, { method: 'POST', body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}

const login = (body) => post('/login', body);
const logout = (body) => post('/logout', body);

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

test('login links the account to the first phone only', async () => {
  const email = 'viewer@example.com';
  const { code } = (await call('POST', email)).body.user;
  const phoneA = 'aaaaaaaaaaaaaaaa';
  const phoneB = 'bbbbbbbbbbbbbbbb';

  // Failed attempts must not link a phone.
  assert.equal((await login({ email, code: 'WRONGCODE', deviceId: phoneB })).status, 401);

  const first = await login({
    email: ' Viewer@Example.com',
    code: ` ${code.toLowerCase()} `,
    deviceId: phoneA,
  });
  assert.equal(first.status, 200);
  assert.deepEqual(first.body, { user: { email } });

  assert.equal((await login({ email, code, deviceId: phoneA })).status, 200);
  assert.equal((await login({ email, code, deviceId: phoneB })).status, 403);
  assert.equal((await login({ email, code, deviceId: phoneA })).status, 200);

  // Deleting and registering again frees the account for a new phone.
  await call('DELETE', email);
  assert.equal((await login({ email, code, deviceId: phoneA })).status, 401);
  const renewed = (await call('POST', email)).body.user;
  assert.equal((await login({ email, code: renewed.code, deviceId: phoneB })).status, 200);
});

test('logout frees the account for another phone with the same code', async () => {
  const email = 'mover@example.com';
  const { code } = (await call('POST', email)).body.user;
  const phoneA = 'aaaaaaaaaaaaaaaa';
  const phoneB = 'bbbbbbbbbbbbbbbb';
  assert.equal((await login({ email, code, deviceId: phoneA })).status, 200);

  // Neither another phone nor a wrong code can unlink phone A.
  await logout({ email, code, deviceId: phoneB });
  await logout({ email, code: 'WRONGCODE', deviceId: phoneA });
  assert.equal((await login({ email, code, deviceId: phoneB })).status, 403);

  assert.equal((await logout({ email, code, deviceId: phoneA })).status, 200);
  assert.equal((await login({ email, code, deviceId: phoneB })).status, 200);
  assert.equal((await login({ email, code, deviceId: phoneA })).status, 403);
});

test('logout succeeds for a deleted user, so the app is never stuck', async () => {
  const gone = { email: 'gone@example.com', code: 'ABCDEFGH', deviceId: 'aaaaaaaaaaaaaaaa' };
  assert.equal((await logout(gone)).status, 200);
  assert.equal((await logout(null)).status, 400);
});

test('simultaneous first logins link only one phone', async () => {
  const email = 'race@example.com';
  const { code } = (await call('POST', email)).body.user;
  const results = await Promise.all(
    ['1', '2', '3', '4'].map((n) => login({ email, code, deviceId: n.repeat(16) })),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 403, 403, 403]);
});

test('login rejects unknown emails and incomplete requests', async () => {
  const deviceId = 'aaaaaaaaaaaaaaaa';
  const unknown = await login({ email: 'nobody@example.com', code: 'ABCDEFGH', deviceId });
  assert.equal(unknown.status, 401);
  assert.equal(unknown.body.error, 'Wrong email or code');
  assert.equal((await login({ email: 'bad', code: 'ABCDEFGH', deviceId })).status, 400);
  assert.equal((await login({ email: EMAIL, code: '', deviceId })).status, 400);
  assert.equal((await login({ email: EMAIL, code: 'ABCDEFGH' })).status, 400);
  assert.equal((await login(null)).status, 400);
});

async function addVideo(body, key = KEY) {
  const response = await worker.fetch('/videos', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

test('adds a video', async () => {
  const link = 'https://example.com/videos/intro.mp4?quality=hd';
  const { status, body } = await addVideo({ name: '  Intro  ', link: ` ${link} ` });
  assert.equal(status, 201);
  assert.equal(body.video.name, 'Intro');
  assert.equal(body.video.link, link);
  assert.equal(typeof body.video.id, 'number');
  assert.match(body.video.createdAt, /^\d{4}-\d\d-\d\dT/);

  const second = await addVideo({ name: 'Second', link: 'http://example.com/2' });
  assert.equal(second.status, 201);
  assert.notEqual(second.body.video.id, body.video.id);
});

test('rejects invalid videos', async () => {
  const link = 'https://example.com/a.mp4';
  for (const body of [
    { name: '', link },
    { name: '   ', link },
    { name: 'x'.repeat(201), link },
    { name: 'A', link: '' },
    { name: 'A', link: 'not a link' },
    { name: 'A', link: 'ftp://example.com/a.mp4' },
    { name: 'A', link: 'javascript:alert(1)' },
    { name: 'A', link: `https://example.com/${'a'.repeat(2048)}` },
    { link },
    null,
  ]) {
    assert.equal((await addVideo(body)).status, 400, JSON.stringify(body)?.slice(0, 80));
  }
});

test('adding a video needs the admin key and POST', async () => {
  const video = { name: 'A', link: 'https://example.com/a.mp4' };
  assert.equal((await addVideo(video, 'wrong')).status, 401);
  const get = await worker.fetch('/videos', { headers: { Authorization: `Bearer ${KEY}` } });
  assert.equal(get.status, 405);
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
