export interface User {
  email: string;
  code: string;
  createdAt: string;
}

const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? '').trim().replace(/\/+$/, '');
const ADMIN_KEY = (process.env.EXPO_PUBLIC_ADMIN_KEY ?? '').trim();
const TIMEOUT_MS = 15_000;

/** False while .env is missing or still holds the placeholders. */
export const isConfigured = [API_URL, ADMIN_KEY].every((v) => v !== '' && !v.includes('REPLACE'));

async function request<T>(method: 'GET' | 'POST' | 'DELETE', email: string): Promise<T> {
  if (!isConfigured) throw new Error('The app is not connected to a server yet');

  const isPost = method === 'POST';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  let body: (T & { error?: string }) | null;
  try {
    response = await fetch(
      `${API_URL}/users${isPost ? '' : `?email=${encodeURIComponent(email)}`}`,
      {
        method,
        headers: { Authorization: `Bearer ${ADMIN_KEY}`, 'Content-Type': 'application/json' },
        body: isPost ? JSON.stringify({ email }) : undefined,
        signal: controller.signal,
      },
    );
    body = await response.json().catch(() => null);
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok || !body) throw new Error(body?.error ?? `Server error (${response.status})`);
  return body;
}

export const registerUser = async (email: string) =>
  (await request<{ user: User }>('POST', email)).user;

export const findUser = async (email: string) => (await request<{ user: User }>('GET', email)).user;

export const deleteUser = async (email: string) =>
  (await request<{ email: string }>('DELETE', email)).email;
