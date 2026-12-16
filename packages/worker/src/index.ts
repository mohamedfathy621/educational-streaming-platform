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

async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname !== '/users') return fail(404, 'Not found');
  if (!(await isAuthorized(request, env))) return fail(401, 'Invalid admin key');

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
