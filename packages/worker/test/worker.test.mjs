// Runs the real Worker against a throwaway local D1 database.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createHash, createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { unstable_dev } from 'wrangler';

const KEY = 'test-admin-key';
const EMAIL = 'person@example.com';
const dir = mkdtempSync(join(tmpdir(), 'worker-test-'));
let worker;

// A stand-in for Backblaze B2's S3 interface. It serves FILES and records each request.
const FILE = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));
const FILES = new Map([
  ['test-bucket/folder/my video.mp4', FILE],
  ['test-bucket/فيلم.mp4', FILE],
]);
const storageRequests = [];
// Stored versions, newest first, for files that can be uploaded and deleted.
const VERSIONS = new Map();
const storage = createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://x');
  const key = decodeURIComponent(pathname.slice(1));
  const versionId = searchParams.get('versionId');
  storageRequests.push({ method: req.method, key, headers: req.headers, versionId });
  if (key === 'test-bucket/forbidden.mp4') return res.writeHead(403).end('<Error/>');
  if (req.method === 'PUT') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    if (!hasValidUploadSignature(req)) return res.writeHead(403).end('<Error/>');
    FILES.set(key, Buffer.concat(chunks));
    VERSIONS.set(key, ['v1']);
    return res.writeHead(200).end();
  }
  const versions = VERSIONS.get(key);
  if (req.method === 'DELETE') {
    if (key.endsWith('read-only.mp4')) return res.writeHead(403).end('<Error/>');
    // Like B2: without a version id the file would only be hidden, so count that as a failure.
    if (!versionId || !versions?.includes(versionId)) return res.writeHead(400).end('<Error/>');
    versions.splice(versions.indexOf(versionId), 1);
    if (versions.length === 0) FILES.delete(key);
    return res.writeHead(204).end();
  }
  if (versions?.length) res.setHeader('x-amz-version-id', versions[0]);
  const file = FILES.get(key);
  if (!file) return res.writeHead(404).end('<Error/>');
  const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
  const start = range ? Number(range[1]) : 0;
  const end = range && range[2] ? Number(range[2]) : file.length - 1;
  res.writeHead(range ? 206 : 200, {
    'Content-Type': 'video/mp4',
    'Content-Length': end - start + 1,
    'Accept-Ranges': 'bytes',
    ...(range && { 'Content-Range': `bytes ${start}-${end}/${file.length}` }),
    'x-amz-request-id': 'not-passed-on',
  });
  res.end(req.method === 'HEAD' ? undefined : file.subarray(start, end + 1));
});

/** Checks a presigned URL the way S3 does, independently of the library the Worker uses. */
function hasValidUploadSignature(req) {
  const url = new URL(req.url, 'http://x');
  const given = url.searchParams.get('X-Amz-Signature');
  url.searchParams.delete('X-Amz-Signature');
  const query = [...url.searchParams]
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .sort()
    .join('&');
  const canonical = `PUT\n${url.pathname}\n${query}\nhost:${req.headers.host}\n\nhost\nUNSIGNED-PAYLOAD`;
  const scope = url.searchParams.get('X-Amz-Credential')?.split('/').slice(1).join('/') ?? '';
  const [date, region, service] = scope.split('/');
  const hmac = (key, text) => createHmac('sha256', key).update(text).digest();
  const signingKey = [region, service, 'aws4_request'].reduce(
    hmac,
    hmac('AWS4test-application-key', date ?? ''),
  );
  const toSign = [
    'AWS4-HMAC-SHA256',
    url.searchParams.get('X-Amz-Date'),
    scope,
    createHash('sha256').update(canonical).digest('hex'),
  ].join('\n');
  return given === createHmac('sha256', signingKey).update(toSign).digest('hex');
}

const start = (ADMIN_KEY, storageVars = {}) =>
  unstable_dev('src/index.ts', {
    config: 'wrangler.toml',
    vars: { ADMIN_KEY, ...storageVars },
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
  await new Promise((resolve) => storage.listen(0, '127.0.0.1', resolve));
  worker = await start(KEY, {
    B2_S3_ENDPOINT: `http://127.0.0.1:${storage.address().port}`,
    B2_BUCKET: 'test-bucket',
    B2_KEY_ID: 'test-key-id',
    B2_APPLICATION_KEY: 'test-application-key',
  });
});

after(async () => {
  await worker?.stop();
  storage.close();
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

async function admin(method, path, body, key = KEY) {
  const response = await worker.fetch(path, {
    method,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

const addVideo = (body, key) => admin('POST', '/videos', body, key);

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

test('adding a video needs the admin key and a supported method', async () => {
  const video = { name: 'A', link: 'https://example.com/a.mp4' };
  assert.equal((await addVideo(video, 'wrong')).status, 401);
  assert.equal((await admin('PUT', '/videos')).status, 405);
});

async function viewer(email) {
  const { code } = (await call('POST', email)).body.user;
  const session = { email, code, deviceId: 'cccccccccccccccc' };
  assert.equal((await login(session)).status, 200);
  return session;
}

const search = (session, query, cursor) => post('/videos/search', { ...session, query, cursor });
const names = (result) => result.body.videos.map((v) => v.name);

test('lists videos page by page, newest first', async () => {
  const session = await viewer('pages@example.com');
  for (let i = 1; i <= 45; i++) {
    await addVideo({ name: `Paging ${String(i).padStart(2, '0')}`, link: 'https://example.com/v' });
  }
  const seen = [];
  let cursor;
  const sizes = [];
  do {
    const page = await search(session, 'paging', cursor);
    assert.equal(page.status, 200);
    assert.deepEqual(Object.keys(page.body.videos[0]).sort(), ['id', 'name']); // no links
    sizes.push(page.body.videos.length);
    seen.push(...names(page));
    cursor = page.body.nextCursor ?? undefined;
  } while (cursor);
  assert.deepEqual(sizes, [20, 20, 5]);
  assert.equal(seen[0], 'Paging 45');
  assert.equal(seen.at(-1), 'Paging 01');
  assert.equal(new Set(seen).size, 45);

  const all = await search(session, '');
  assert.equal(all.body.videos.length, 20);
  assert.notEqual(all.body.nextCursor, null);
});

test('search matches part of the name, including Arabic spelling variants', async () => {
  const session = await viewer('arabic@example.com');
  for (const name of [
    'أحمد والقمر',
    'مُحَمَّد',
    'المدرسة الجديدة',
    'مستشفى المدينة',
    'مسؤول',
    'Intro To CHESS',
    '100% real',
    'snake_case',
  ]) {
    await addVideo({ name, link: 'https://example.com/v' });
  }
  const finds = async (query) => names(await search(session, query));

  assert.deepEqual(await finds('احمد'), ['أحمد والقمر']); // hamza on alef
  assert.deepEqual(await finds('القمر'), ['أحمد والقمر']); // a later word
  assert.deepEqual(await finds('محمد'), ['مُحَمَّد']); // diacritics in the name
  assert.deepEqual(await finds('مُحمّد'), ['مُحَمَّد']); // diacritics in the search
  assert.deepEqual(await finds('مدرسه'), ['المدرسة الجديدة']); // taa marbuta
  assert.deepEqual(await finds('مستشفي'), ['مستشفى المدينة']); // alef maksura
  assert.deepEqual(await finds('مسوول'), ['مسؤول']); // hamza on waw
  assert.deepEqual(await finds('مـحـمـد'), ['مُحَمَّد']); // tatweel
  assert.deepEqual(await finds('ا\u0654حمد'), ['أحمد والقمر']); // hamza typed separately
  assert.deepEqual(await finds('chess'), ['Intro To CHESS']);
  assert.deepEqual(await finds('  CHE '), ['Intro To CHESS']);
  // % and _ are literal characters, not wildcards.
  assert.deepEqual(await finds('%'), ['100% real']);
  assert.deepEqual(await finds('_'), ['snake_case']);
  assert.deepEqual(await finds('غير موجود'), []);
});

test('only a user logged in on this phone can list videos', async () => {
  const session = await viewer('lister@example.com');
  assert.equal((await search({ ...session, code: 'WRONGCODE' }, '')).status, 401);
  assert.equal((await search({ ...session, deviceId: 'dddddddddddddddd' }, '')).status, 403);

  await logout(session);
  assert.equal((await search(session, '')).status, 403);
  await login(session);
  assert.equal((await search(session, '')).status, 200);

  await call('DELETE', session.email);
  assert.equal((await search(session, '')).status, 401);
});

test('rejects bad search requests', async () => {
  const session = await viewer('bad-search@example.com');
  assert.equal((await search(session, 'x'.repeat(101))).status, 400);
  for (const cursor of [0, -1, 1.5, 'abc', '5']) {
    assert.equal((await search(session, '', cursor)).status, 400, String(cursor));
  }
  const get = await worker.fetch('/videos/search');
  assert.equal(get.status, 405);
});

function stream(id, session, extraHeaders = {}, method = 'GET', target = worker) {
  return target.fetch(`/videos/${id}/stream`, {
    method,
    headers: {
      ...(session && {
        'X-User-Email': session.email,
        'X-User-Code': session.code,
        'X-Device-Id': session.deviceId,
      }),
      ...extraHeaders,
    },
  });
}

const FRIENDLY_LINK = 'https://f003.backblazeb2.com/file/test-bucket/folder/my+video.mp4';
const videoWithLink = async (link) =>
  (await addVideo({ name: `Stream ${Math.random()}`, link })).body.video.id;

test('streams a video from the bucket, passing the Range on for seeking', async () => {
  const session = await viewer('stream@example.com');
  // A "Friendly URL", where Backblaze writes spaces as +.
  const id = await videoWithLink(FRIENDLY_LINK);

  storageRequests.length = 0;
  const part = await stream(id, session, { Range: 'bytes=10-19' });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('Content-Range'), 'bytes 10-19/1000');
  assert.equal(part.headers.get('Content-Length'), '10');
  assert.equal(part.headers.get('Accept-Ranges'), 'bytes');
  assert.equal(part.headers.get('Content-Type'), 'video/mp4');
  assert.equal(part.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(part.headers.get('x-amz-request-id'), null);
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), FILE.subarray(10, 20));

  assert.equal(storageRequests.length, 1);
  const [sent] = storageRequests;
  assert.equal(sent.key, 'test-bucket/folder/my video.mp4');
  assert.equal(sent.headers.range, 'bytes=10-19');
  assert.match(sent.headers.authorization, /^AWS4-HMAC-SHA256 Credential=test-key-id\//);

  const whole = await stream(id, session);
  assert.equal(whole.status, 200);
  assert.equal((await whole.arrayBuffer()).byteLength, 1000);

  const head = await stream(id, session, {}, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('Content-Length'), '1000');
});

test('accepts both forms of S3 link, with an Arabic file name', async () => {
  const session = await viewer('s3-links@example.com');
  const name = encodeURIComponent('فيلم.mp4');
  for (const link of [
    `https://test-bucket.s3.us-west-004.backblazeb2.com/${name}`,
    `https://s3.us-west-004.backblazeb2.com/test-bucket/${name}`,
  ]) {
    const response = await stream(await videoWithLink(link), session, { Range: 'bytes=0-0' });
    assert.equal(response.status, 206, link);
    await response.arrayBuffer();
  }
});

test('only a user logged in on this phone can stream, and storage is never asked otherwise', async () => {
  const session = await viewer('stream-guard@example.com');
  const id = await videoWithLink(FRIENDLY_LINK);
  storageRequests.length = 0;

  assert.equal((await stream(id, null)).status, 400);
  assert.equal((await stream(id, { ...session, code: 'WRONGCODE' })).status, 401);
  assert.equal((await stream(id, { ...session, deviceId: 'dddddddddddddddd' })).status, 403);
  await logout(session);
  assert.equal((await stream(id, session)).status, 403);
  assert.equal(storageRequests.length, 0);
});

test('reports videos that cannot be streamed', async () => {
  const session = await viewer('stream-errors@example.com');
  const status = async (id, method) => (await stream(id, session, {}, method)).status;

  assert.equal(await status(999999), 404); // no such video
  assert.equal(await status(await videoWithLink('https://example.com/a.mp4')), 422);
  const otherBucket = 'https://f003.backblazeb2.com/file/other-bucket/a.mp4';
  assert.equal(await status(await videoWithLink(otherBucket)), 422);
  const missing = 'https://f003.backblazeb2.com/file/test-bucket/missing.mp4';
  assert.equal(await status(await videoWithLink(missing)), 404);
  const forbidden = 'https://f003.backblazeb2.com/file/test-bucket/forbidden.mp4';
  assert.equal(await status(await videoWithLink(forbidden)), 502);
  assert.equal(await status(1, 'POST'), 405);
});

test('uploads straight to storage, then plays and deletes the file', async () => {
  const session = await viewer('uploads@example.com');
  const begun = await admin('POST', '/videos/uploads', { fileName: 'درس 1.MP4', size: 1000 });
  assert.equal(begun.status, 201);
  const { uploadUrl, contentType, link } = begun.body;
  assert.equal(contentType, 'video/mp4');
  assert.match(link, /\/test-bucket\/uploads\/[0-9a-f-]{36}\.mp4$/);
  assert.equal(new URL(uploadUrl).searchParams.get('X-Amz-Expires'), '3600');
  assert.ok(!uploadUrl.includes('test-application-key'));

  const put = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: FILE,
  });
  assert.equal(put.status, 200);
  // The link is only good for that one file.
  const other = await fetch(uploadUrl.replace('/uploads/', '/other/'), {
    method: 'PUT',
    body: FILE,
  });
  assert.equal(other.status, 403);

  const { id } = (await addVideo({ name: 'Uploaded', link })).body.video;
  const played = await stream(id, session);
  assert.equal(played.status, 200);
  assert.deepEqual(Buffer.from(await played.arrayBuffer()), FILE);

  const key = decodeURIComponent(new URL(link).pathname.slice(1));
  VERSIONS.set(key, ['v2', 'v1']); // An older version must not be left behind.
  assert.deepEqual((await admin('DELETE', `/videos/${id}`)).body, { id });
  assert.equal(FILES.has(key), false);
  assert.equal((await stream(id, session)).status, 404);
  assert.equal((await admin('DELETE', `/videos/${id}`)).body.code, 'video_not_found');
});

test('refuses uploads that are not a usable video file', async () => {
  const code = async (body) => (await admin('POST', '/videos/uploads', body)).body.code;
  for (const fileName of ['notes.pdf', 'video', 'a.constructor', '', undefined]) {
    assert.equal(await code({ fileName, size: 10 }), 'unsupported_video', String(fileName));
  }
  for (const size of [0, -1, 1.5, '10', undefined]) {
    assert.equal(await code({ fileName: 'a.mp4', size }), 'invalid_file_size', String(size));
  }
  assert.equal(await code({ fileName: 'a.mp4', size: 5_000_000_001 }), 'file_too_large');
  assert.equal(await code(null), 'unsupported_video');
});

test('uses the file type when the name has no extension', async () => {
  const start = (mimeType) =>
    admin('POST', '/videos/uploads', { fileName: 'Lesson 1', size: 10, mimeType });
  const { body } = await start('video/quicktime');
  assert.equal(body.contentType, 'video/quicktime');
  assert.match(body.link, /\.mov$/);
  assert.equal((await start('video/avi')).body.code, 'unsupported_video');
});

test('renames a video', async () => {
  const { id } = (await addVideo({ name: 'Old name', link: 'https://example.com/v' })).body.video;
  const renamed = await admin('PATCH', `/videos/${id}`, { name: '  الاسم الجديد ' });
  assert.deepEqual(renamed.body, { video: { id, name: 'الاسم الجديد' } });
  assert.deepEqual(
    names(await admin('GET', `/videos?query=${encodeURIComponent('الاسم الجديد')}`)),
    ['الاسم الجديد'],
  );
  assert.equal((await admin('PATCH', `/videos/${id}`, { name: ' ' })).body.code, 'missing_name');
  assert.equal(
    (await admin('PATCH', `/videos/${id}`, { name: 'x'.repeat(201) })).body.code,
    'name_too_long',
  );
  assert.equal(
    (await admin('PATCH', '/videos/999999', { name: 'A' })).body.code,
    'video_not_found',
  );
});

test('deleting keeps what it should', async () => {
  // Two entries for one file, with differently written links: the file goes with the last.
  FILES.set('test-bucket/shared.mp4', FILE);
  VERSIONS.set('test-bucket/shared.mp4', ['v1']);
  const first = await videoWithLink('https://f003.backblazeb2.com/file/test-bucket/shared.mp4');
  const second = await videoWithLink(
    'https://s3.us-west-004.backblazeb2.com/test-bucket/shared.mp4',
  );
  assert.equal((await admin('DELETE', `/videos/${first}`)).status, 200);
  assert.equal(FILES.has('test-bucket/shared.mp4'), true);
  assert.equal((await admin('DELETE', `/videos/${second}`)).status, 200);
  assert.equal(FILES.has('test-bucket/shared.mp4'), false);

  // With a read-only key the file stays, so the video must stay listed too.
  FILES.set('test-bucket/read-only.mp4', FILE);
  VERSIONS.set('test-bucket/read-only.mp4', ['v1']);
  const kept = await videoWithLink('https://f003.backblazeb2.com/file/test-bucket/read-only.mp4');
  assert.equal((await admin('DELETE', `/videos/${kept}`)).body.code, 'storage_denied');
  assert.equal((await admin('PATCH', `/videos/${kept}`, { name: 'Still here' })).status, 200);

  // Files that are already gone, and links to other sites, are simply removed from the list.
  const missing = await videoWithLink('https://f003.backblazeb2.com/file/test-bucket/gone.mp4');
  assert.equal((await admin('DELETE', `/videos/${missing}`)).status, 200);
  storageRequests.length = 0;
  const elsewhere = await videoWithLink('https://example.com/a.mp4');
  assert.equal((await admin('DELETE', `/videos/${elsewhere}`)).status, 200);
  assert.equal(storageRequests.length, 0);
});

test('managing videos needs the admin key', async () => {
  const id = await videoWithLink('https://example.com/guarded');
  for (const [method, path] of [
    ['GET', '/videos'],
    ['POST', '/videos/uploads'],
    ['PATCH', `/videos/${id}`],
    ['DELETE', `/videos/${id}`],
  ]) {
    const body = method === 'GET' ? undefined : { name: 'x', fileName: 'a.mp4', size: 1 };
    assert.equal((await admin(method, path, body, 'wrong')).status, 401, method + path);
  }
  const page = await admin('GET', '/videos');
  assert.equal(page.body.videos.length, 20);
  const next = await admin('GET', `/videos?cursor=${page.body.nextCursor}`);
  assert.ok(next.body.videos[0].id < page.body.videos[19].id);
  assert.equal((await admin('GET', '/videos?cursor=abc')).body.code, 'invalid_page');
});

test('every error has a code the apps can translate', async () => {
  const unknown = await login({
    email: 'nobody@example.com',
    code: 'ABCDEFGH',
    deviceId: 'aaaaaaaaaaaaaaaa',
  });
  assert.deepEqual(unknown.body, { code: 'wrong_credentials', error: 'Wrong email or code' });

  const taken = await call('POST', 'coded@example.com').then(() =>
    call('POST', 'coded@example.com'),
  );
  assert.equal(taken.body.code, 'email_taken');
  assert.equal((await call('GET', 'missing@example.com')).body.code, 'user_not_found');
  assert.equal((await call('GET', 'x', { key: 'wrong' })).body.code, 'invalid_admin_key');
  const long = await addVideo({ name: 'x'.repeat(201), link: 'https://example.com/a' });
  assert.deepEqual(long.body, {
    code: 'name_too_long',
    error: 'The name can be at most 200 characters',
  });
  assert.equal((await addVideo({ name: 'A', link: 'nope' })).body.code, 'invalid_link');
  const session = await viewer('coded-viewer@example.com');
  assert.equal((await search(session, 'x'.repeat(101))).body.code, 'query_too_long');
  assert.equal(
    (await search({ ...session, deviceId: 'ffffffffffffffff' }, '')).body.code,
    'device_mismatch',
  );
});

test('streaming waits until storage is configured', async () => {
  const unconfigured = await start(KEY);
  try {
    const session = await viewer('unconfigured@example.com');
    const id = await videoWithLink(FRIENDLY_LINK);
    assert.equal((await stream(id, session, {}, 'GET', unconfigured)).status, 503);
  } finally {
    await unconfigured.stop();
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
