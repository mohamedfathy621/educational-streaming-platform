import {
  type B2Env,
  deleteFromB2,
  fetchFromB2,
  isB2Configured,
  linkForKey,
  objectKeyFromLink,
  signUpload,
} from './b2';

interface Env extends B2Env {
  DB: D1Database;
  ADMIN_KEY?: string;
}

interface User {
  email: string;
  code: string;
  createdAt: string;
}

const USER_COLUMNS = 'email, code, created_at AS createdAt';

interface Video {
  id: number;
  name: string;
  link: string;
  createdAt: string;
}

const MAX_NAME_LENGTH = 200;
const MAX_LINK_LENGTH = 2048;
const PAGE_SIZE = 20;
const MAX_QUERY_LENGTH = 100;

// The largest file B2 accepts in a single upload.
const MAX_UPLOAD_BYTES = 5_000_000_000;
// The link only has to be valid when the upload starts, not until it finishes.
const UPLOAD_LINK_SECONDS = 60 * 60;
const VIDEO_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
};

// 32 characters, without the easily confused 0/O and 1/I.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;

function generateCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  // 256 is a multiple of 32, so the modulo introduces no bias.
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

async function isAuthorized(request: Request, env: Env): Promise<boolean> {
  // Refuse everything until a real key has been configured.
  if (!env.ADMIN_KEY || env.ADMIN_KEY.startsWith('REPLACE_')) return false;
  const encoder = new TextEncoder();
  // Hashing gives both sides equal length, which timingSafeEqual requires.
  const [given, expected] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(request.headers.get('Authorization') ?? '')),
    crypto.subtle.digest('SHA-256', encoder.encode(`Bearer ${env.ADMIN_KEY}`)),
  ]);
  return crypto.subtle.timingSafeEqual(given, expected);
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

/**
 * Every error the Worker returns. The apps show their own translation of `code`, so a
 * code must never change meaning; `error` is the English text for anything else.
 */
const ERRORS = {
  method_not_allowed: 'Method not allowed',
  invalid_email: 'Enter a valid email address',
  missing_code: 'Enter your code',
  invalid_device: 'This device could not be identified',
  wrong_credentials: 'Wrong email or code',
  device_mismatch: 'This account is already in use on another device',
  invalid_page: 'Invalid page',
  video_not_found: 'No video with this id',
  storage_not_configured: 'Video storage is not set up yet',
  link_not_in_bucket: "This video's link is not a file in the Backblaze bucket",
  file_missing: 'The video file is missing from storage',
  storage_error: 'Video storage error',
  missing_name: 'Enter the video name',
  invalid_link: 'Enter a valid link starting with http:// or https://',
  not_found: 'Not found',
  invalid_admin_key: 'Invalid admin key',
  email_taken: 'This email is already registered',
  user_not_found: 'No user with this email',
  storage_denied: 'The Backblaze key is not allowed to do this. It needs Read and Write access',
  unsupported_video: 'Choose an MP4, M4V, MOV, WebM or MKV video',
  invalid_file_size: 'The file is empty or its size is unknown',
  file_too_large: 'The video can be at most 5 GB',
  server_error: 'Server error',
  query_too_long: `Search can be at most ${MAX_QUERY_LENGTH} characters`,
  name_too_long: `The name can be at most ${MAX_NAME_LENGTH} characters`,
} as const;

export type ErrorCode = keyof typeof ERRORS;

function fail(status: number, code: ErrorCode): Response {
  return json({ code, error: ERRORS[code] }, status);
}

interface Credentials {
  email: string;
  code: string;
  deviceId: string;
}

type Body = Record<string, unknown>;

/**
 * Reads a POST body that carries the user's login (/login, /logout, /videos/search),
 * or returns the error response to send.
 */
async function readCredentials(
  request: Request,
): Promise<{ credentials: Credentials; body: Body } | Response> {
  if (request.method !== 'POST') return fail(405, 'method_not_allowed');

  const parsed = await request.json<unknown>().catch(() => null);
  const body: Body = parsed !== null && typeof parsed === 'object' ? (parsed as Body) : {};
  const credentials = parseCredentials(body.email, body.code, body.deviceId);
  return credentials instanceof Response ? credentials : { credentials, body };
}

function parseCredentials(
  rawEmail: unknown,
  rawCode: unknown,
  deviceId: unknown,
): Credentials | Response {
  const email = normalizeEmail(rawEmail);
  const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
  if (!email) return fail(400, 'invalid_email');
  if (!code) return fail(400, 'missing_code');
  if (typeof deviceId !== 'string' || !/^[\w-]{8,64}$/.test(deviceId)) {
    return fail(400, 'invalid_device');
  }
  return { email, code, deviceId };
}

/** Returns an error response unless the user is logged in on this phone. */
async function refuseUnlessLoggedIn(env: Env, credentials: Credentials): Promise<Response | null> {
  const user = await env.DB.prepare(
    'SELECT device_id AS deviceId FROM users WHERE email = ? AND code = ?',
  )
    .bind(credentials.email, credentials.code)
    .first<{ deviceId: string | null }>();
  if (!user) return fail(401, 'wrong_credentials');
  if (user.deviceId !== credentials.deviceId) {
    return fail(403, 'device_mismatch');
  }
  return null;
}

/** Public endpoint. The first successful login links the account to that phone. */
async function login(request: Request, env: Env): Promise<Response> {
  const read = await readCredentials(request);
  if (read instanceof Response) return read;
  const { email, code, deviceId } = read.credentials;

  // One statement checks and links, so two phones logging in at once cannot both succeed.
  const user = await env.DB.prepare(
    `UPDATE users SET device_id = ?1
     WHERE email = ?2 AND code = ?3 AND (device_id IS NULL OR device_id = ?1)
     RETURNING email`,
  )
    .bind(deviceId, email, code)
    .first<{ email: string }>();
  if (user) return json({ user });

  const linkedElsewhere = await env.DB.prepare('SELECT 1 FROM users WHERE email = ? AND code = ?')
    .bind(email, code)
    .first();
  return linkedElsewhere ? fail(403, 'device_mismatch') : fail(401, 'wrong_credentials'); // Does not reveal which emails are registered.
}

/** Public endpoint. Unlinks the phone so the account can be used on another one. */
async function logout(request: Request, env: Env): Promise<Response> {
  const read = await readCredentials(request);
  if (read instanceof Response) return read;
  const { email, code, deviceId } = read.credentials;

  await env.DB.prepare(
    'UPDATE users SET device_id = NULL WHERE email = ? AND code = ? AND device_id = ?',
  )
    .bind(email, code, deviceId)
    .run();
  // Succeeds even if nothing matched (for example, the user was deleted): either way
  // this phone is not linked to the account, so the app can forget the login.
  return json({ ok: true });
}

// Spellings treated as the same letter when searching, mostly Arabic.
const SEARCH_FOLDS: [string, string][] = [
  ['أ', 'ا'],
  ['إ', 'ا'],
  ['آ', 'ا'],
  ['ٱ', 'ا'],
  ['ة', 'ه'],
  ['ى', 'ي'],
  ['ی', 'ي'], // Persian yeh
  ['ؤ', 'و'],
  ['ئ', 'ي'],
  ['ک', 'ك'], // Persian kaf
];
// Ignored when searching: Arabic diacritics (tashkeel), superscript alef, tatweel, and the
// combining hamza marks, so names typed with a separate hamza still match.
const SEARCH_IGNORED = [
  ...Array.from({ length: 8 }, (_, i) => String.fromCharCode(0x064b + i)), // U+064B to U+0652
  '\u0654',
  '\u0655',
  '\u0670',
  '\u0640',
];

/** The query side of the search. Must match searchableNameSql. */
function searchable(text: string): string {
  let result = text.normalize('NFC').replace(/[A-Z]/g, (c) => c.toLowerCase());
  for (const mark of SEARCH_IGNORED) result = result.replaceAll(mark, '');
  for (const [from, to] of SEARCH_FOLDS) result = result.replaceAll(from, to);
  return result;
}

/**
 * The same changes as searchable(), applied to the name column in SQL. It is applied
 * when searching, so stored names never need rewriting. lower() only changes A to Z,
 * like searchable().
 */
const searchableNameSql = [
  ...SEARCH_IGNORED.map((mark): [string, string] => [mark, '']),
  ...SEARCH_FOLDS,
].reduce((sql, [from, to]) => `replace(${sql}, '${from}', '${to}')`, 'lower(name)');

/** User endpoint: one page of videos for a user logged in on this phone. */
async function searchVideos(request: Request, env: Env): Promise<Response> {
  const read = await readCredentials(request);
  if (read instanceof Response) return read;
  const { credentials, body } = read;

  const refusal = await refuseUnlessLoggedIn(env, credentials);
  return refusal ?? listVideos(env, body.query, body.cursor ?? null);
}

/** One page of videos, newest first, optionally filtered by part of the name. */
async function listVideos(env: Env, rawQuery: unknown, cursor: unknown): Promise<Response> {
  const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  if (query.length > MAX_QUERY_LENGTH) {
    return fail(400, 'query_too_long');
  }
  if (cursor !== null && !(Number.isSafeInteger(cursor) && (cursor as number) > 0)) {
    return fail(400, 'invalid_page');
  }

  const conditions: string[] = [];
  const params: (string | number)[] = [];
  if (cursor !== null) {
    conditions.push('id < ?');
    params.push(cursor as number);
  }
  const term = searchable(query);
  if (term !== '') {
    conditions.push(`${searchableNameSql} LIKE ? ESCAPE '\\'`);
    params.push(`%${term.replace(/[\\%_]/g, '\\$&')}%`);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  // One extra row tells whether another page exists.
  const { results } = await env.DB.prepare(
    `SELECT id, name FROM videos ${where} ORDER BY id DESC LIMIT ${PAGE_SIZE + 1}`,
  )
    .bind(...params)
    .all<{ id: number; name: string }>();

  const videos = results.slice(0, PAGE_SIZE);
  const nextCursor = results.length > PAGE_SIZE ? videos[videos.length - 1].id : null;
  return json({ videos, nextCursor });
}

// Response headers from storage that the video player needs, mostly for seeking.
const STREAM_HEADERS = [
  'Content-Type',
  'Content-Length',
  'Content-Range',
  'Accept-Ranges',
  'ETag',
  'Last-Modified',
];

/**
 * User endpoint: GET /videos/:id/stream plays a video from the private bucket. The
 * player sends the login in X-User-* headers on every request, and seeking sends a
 * Range header, which is passed on so only the needed part is downloaded.
 */
async function streamVideo(request: Request, env: Env, id: number): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return fail(405, 'method_not_allowed');
  }
  const credentials = parseCredentials(
    request.headers.get('X-User-Email'),
    request.headers.get('X-User-Code'),
    request.headers.get('X-Device-Id'),
  );
  if (credentials instanceof Response) return credentials;
  const refusal = await refuseUnlessLoggedIn(env, credentials);
  if (refusal) return refusal;

  const video = await env.DB.prepare('SELECT link FROM videos WHERE id = ?')
    .bind(id)
    .first<{ link: string }>();
  if (!video) return fail(404, 'video_not_found');
  if (!isB2Configured(env)) return fail(503, 'storage_not_configured');
  const key = objectKeyFromLink(video.link, env);
  if (!key) return fail(422, 'link_not_in_bucket');

  const stored = await fetchFromB2(
    env as Required<Env>,
    key,
    request.method,
    request.headers.get('Range'),
  );
  if (stored.status === 404) return fail(404, 'file_missing');
  if (![200, 206, 304, 416].includes(stored.status)) {
    console.error('Storage error', stored.status, await stored.text().catch(() => ''));
    return fail(502, 'storage_error');
  }
  const headers = new Headers({ 'Cache-Control': 'private, no-store' });
  for (const name of STREAM_HEADERS) {
    const value = stored.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(request.method === 'HEAD' ? null : stored.body, {
    status: stored.status,
    headers,
  });
}

function parseVideoName(value: unknown): string | Response {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name) return fail(400, 'missing_name');
  return name.length > MAX_NAME_LENGTH ? fail(400, 'name_too_long') : name;
}

/** Admin endpoints for videos. The caller has already checked the admin key. */
async function handleVideos(request: Request, env: Env, url: URL): Promise<Response> {
  if (url.pathname === '/videos') {
    if (request.method === 'POST') return addVideo(request, env);
    if (request.method !== 'GET') return fail(405, 'method_not_allowed');
    const cursor = url.searchParams.get('cursor');
    return listVideos(env, url.searchParams.get('query'), cursor === null ? null : Number(cursor));
  }
  if (url.pathname === '/videos/uploads') {
    return request.method === 'POST' ? startUpload(request, env) : fail(405, 'method_not_allowed');
  }
  const id = Number(url.pathname.slice('/videos/'.length));
  if (request.method === 'PATCH') return renameVideo(request, env, id);
  if (request.method === 'DELETE') return deleteVideo(env, id);
  return fail(405, 'method_not_allowed');
}

/**
 * POST /videos/uploads returns a temporary link for uploading one file straight to B2,
 * because a video is too large to pass through the Worker. Once it is uploaded, the
 * app saves the returned `link` with POST /videos.
 */
async function startUpload(request: Request, env: Env): Promise<Response> {
  const body = await request
    .json<{ fileName?: unknown; size?: unknown; mimeType?: unknown } | null>()
    .catch(() => null);
  const fileExtension =
    typeof body?.fileName === 'string' ? body.fileName.split('.').pop()?.toLowerCase() : undefined;
  // Some phones give the name without its extension, so the file's type is the fallback.
  const extension =
    fileExtension && Object.hasOwn(VIDEO_TYPES, fileExtension)
      ? fileExtension
      : Object.keys(VIDEO_TYPES).find((key) => VIDEO_TYPES[key] === body?.mimeType);
  if (!extension) return fail(400, 'unsupported_video');
  const contentType = VIDEO_TYPES[extension];
  const size = body?.size;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0) {
    return fail(400, 'invalid_file_size');
  }
  if (size > MAX_UPLOAD_BYTES) return fail(400, 'file_too_large');
  if (!isB2Configured(env)) return fail(503, 'storage_not_configured');

  // A random name, so an upload can never replace another video.
  const key = `uploads/${crypto.randomUUID()}.${extension}`;
  const uploadUrl = await signUpload(env as Required<Env>, key, UPLOAD_LINK_SECONDS);
  return json({ uploadUrl, contentType, link: linkForKey(env, key) }, 201);
}

/** PATCH /videos/:id changes the name. */
async function renameVideo(request: Request, env: Env, id: number): Promise<Response> {
  const body = await request.json<{ name?: unknown } | null>().catch(() => null);
  const name = parseVideoName(body?.name);
  if (name instanceof Response) return name;
  const video = await env.DB.prepare('UPDATE videos SET name = ? WHERE id = ? RETURNING id, name')
    .bind(name, id)
    .first<{ id: number; name: string }>();
  return video ? json({ video }) : fail(404, 'video_not_found');
}

/** DELETE /videos/:id removes the video and its file in the bucket. */
async function deleteVideo(env: Env, id: number): Promise<Response> {
  const video = await env.DB.prepare('SELECT link FROM videos WHERE id = ?')
    .bind(id)
    .first<{ link: string }>();
  if (!video) return fail(404, 'video_not_found');

  const key = objectKeyFromLink(video.link, env);
  if (key && !(await isFileUsedElsewhere(env, key, id))) {
    if (!isB2Configured(env)) return fail(503, 'storage_not_configured');
    // The file goes first: if this fails, the video stays listed and can be deleted again.
    const failure = await deleteFromB2(env as Required<Env>, key);
    if (failure !== null) {
      console.error('Storage delete error', failure);
      return failure === 401 || failure === 403
        ? fail(502, 'storage_denied')
        : fail(502, 'storage_error');
    }
  }
  await env.DB.prepare('DELETE FROM videos WHERE id = ?').bind(id).run();
  return json({ id });
}

/** The same file can be added twice, possibly with differently written links. */
async function isFileUsedElsewhere(env: Env, key: string, id: number): Promise<boolean> {
  const { results } = await env.DB.prepare('SELECT link FROM videos WHERE id != ?')
    .bind(id)
    .all<{ link: string }>();
  return results.some(({ link }) => objectKeyFromLink(link, env) === key);
}

/** POST /videos saves a video's name and link. */
async function addVideo(request: Request, env: Env): Promise<Response> {
  const body = await request.json<{ name?: unknown; link?: unknown } | null>().catch(() => null);
  const name = parseVideoName(body?.name);
  if (name instanceof Response) return name;
  const link = typeof body?.link === 'string' ? body.link.trim() : '';
  if (!isWebLink(link)) return fail(400, 'invalid_link');

  const video = await env.DB.prepare(
    'INSERT INTO videos (name, link) VALUES (?, ?) RETURNING id, name, link, created_at AS createdAt',
  )
    .bind(name, link)
    .first<Video>();
  return json({ video }, 201);
}

function isWebLink(value: string): boolean {
  if (value.length > MAX_LINK_LENGTH) return false;
  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch {
    return false;
  }
}

async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === '/login') return login(request, env);
  if (url.pathname === '/logout') return logout(request, env);
  if (url.pathname === '/videos/search') return searchVideos(request, env);
  const stream = url.pathname.match(/^\/videos\/([1-9]\d{0,15})\/stream$/);
  if (stream) return streamVideo(request, env, Number(stream[1]));
  const isVideos = /^\/videos(\/uploads|\/[1-9]\d{0,15})?$/.test(url.pathname);
  if (url.pathname !== '/users' && !isVideos) return fail(404, 'not_found');
  if (!(await isAuthorized(request, env))) return fail(401, 'invalid_admin_key');
  if (isVideos) return handleVideos(request, env, url);

  let rawEmail: unknown = url.searchParams.get('email');
  if (request.method === 'POST') {
    const body = await request.json<{ email?: unknown } | null>().catch(() => null);
    rawEmail = body?.email;
  }
  const email = normalizeEmail(rawEmail);

  switch (request.method) {
    case 'POST': {
      if (!email) return fail(400, 'invalid_email');
      const user = await env.DB.prepare(
        `INSERT INTO users (email, code) VALUES (?, ?) ON CONFLICT (email) DO NOTHING RETURNING ${USER_COLUMNS}`,
      )
        .bind(email, generateCode())
        .first<User>();
      return user ? json({ user }, 201) : fail(409, 'email_taken');
    }
    case 'GET': {
      if (!email) return fail(400, 'invalid_email');
      const user = await env.DB.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE email = ?`)
        .bind(email)
        .first<User>();
      return user ? json({ user }) : fail(404, 'user_not_found');
    }
    case 'DELETE': {
      if (!email) return fail(400, 'invalid_email');
      const deleted = await env.DB.prepare('DELETE FROM users WHERE email = ? RETURNING email')
        .bind(email)
        .first<{ email: string }>();
      return deleted ? json({ email: deleted.email }) : fail(404, 'user_not_found');
    }
    default:
      return fail(405, 'method_not_allowed');
  }
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (error) {
      console.error(error);
      return fail(500, 'server_error');
    }
  },
} satisfies ExportedHandler<Env>;
