interface Env {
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

function fail(status: number, error: string): Response {
  return json({ error }, status);
}

interface Credentials {
  email: string;
  code: string;
  deviceId: string;
}

/** Reads the body shared by /login and /logout, or returns the error response to send. */
async function readCredentials(request: Request): Promise<Credentials | Response> {
  if (request.method !== 'POST') return fail(405, 'Method not allowed');

  const body = await request
    .json<{ email?: unknown; code?: unknown; deviceId?: unknown } | null>()
    .catch(() => null);
  const email = normalizeEmail(body?.email);
  const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : '';
  const deviceId = body?.deviceId;
  if (!email) return fail(400, 'Enter a valid email address');
  if (!code) return fail(400, 'Enter your code');
  if (typeof deviceId !== 'string' || !/^[\w-]{8,64}$/.test(deviceId)) {
    return fail(400, 'This device could not be identified');
  }
  return { email, code, deviceId };
}

/** Public endpoint. The first successful login links the account to that phone. */
async function login(request: Request, env: Env): Promise<Response> {
  const credentials = await readCredentials(request);
  if (credentials instanceof Response) return credentials;
  const { email, code, deviceId } = credentials;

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
  return linkedElsewhere
    ? fail(403, 'This account is already in use on another device')
    : fail(401, 'Wrong email or code'); // Does not reveal which emails are registered.
}

/** Public endpoint. Unlinks the phone so the account can be used on another one. */
async function logout(request: Request, env: Env): Promise<Response> {
  const credentials = await readCredentials(request);
  if (credentials instanceof Response) return credentials;
  const { email, code, deviceId } = credentials;

  await env.DB.prepare(
    'UPDATE users SET device_id = NULL WHERE email = ? AND code = ? AND device_id = ?',
  )
    .bind(email, code, deviceId)
    .run();
  // Succeeds even if nothing matched (for example, the user was deleted): either way
  // this phone is not linked to the account, so the app can forget the login.
  return json({ ok: true });
}

/** Admin endpoint: POST /videos saves a video's name and link. */
async function addVideo(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') return fail(405, 'Method not allowed');

  const body = await request.json<{ name?: unknown; link?: unknown } | null>().catch(() => null);
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const link = typeof body?.link === 'string' ? body.link.trim() : '';
  if (!name) return fail(400, 'Enter the video name');
  if (name.length > MAX_NAME_LENGTH) {
    return fail(400, `The name can be at most ${MAX_NAME_LENGTH} characters`);
  }
  if (!isWebLink(link)) return fail(400, 'Enter a valid link starting with http:// or https://');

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
  if (url.pathname !== '/users' && url.pathname !== '/videos') return fail(404, 'Not found');
  if (!(await isAuthorized(request, env))) return fail(401, 'Invalid admin key');
  if (url.pathname === '/videos') return addVideo(request, env);

  let rawEmail: unknown = url.searchParams.get('email');
  if (request.method === 'POST') {
    const body = await request.json<{ email?: unknown } | null>().catch(() => null);
    rawEmail = body?.email;
  }
  const email = normalizeEmail(rawEmail);

  switch (request.method) {
    case 'POST': {
      if (!email) return fail(400, 'Enter a valid email address');
      const user = await env.DB.prepare(
        `INSERT INTO users (email, code) VALUES (?, ?) ON CONFLICT (email) DO NOTHING RETURNING ${USER_COLUMNS}`,
      )
        .bind(email, generateCode())
        .first<User>();
      return user ? json({ user }, 201) : fail(409, 'This email is already registered');
    }
    case 'GET': {
      if (!email) return fail(400, 'Enter a valid email address');
      const user = await env.DB.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE email = ?`)
        .bind(email)
        .first<User>();
      return user ? json({ user }) : fail(404, 'No user with this email');
    }
    case 'DELETE': {
      if (!email) return fail(400, 'Enter a valid email address');
      const deleted = await env.DB.prepare('DELETE FROM users WHERE email = ? RETURNING email')
        .bind(email)
        .first<{ email: string }>();
      return deleted ? json({ email: deleted.email }) : fail(404, 'No user with this email');
    }
    default:
      return fail(405, 'Method not allowed');
  }
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (error) {
      console.error(error);
      return fail(500, 'Server error');
    }
  },
} satisfies ExportedHandler<Env>;
