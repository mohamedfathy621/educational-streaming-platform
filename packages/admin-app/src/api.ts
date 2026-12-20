export interface User {
  email: string;
  code: string;
  createdAt: string;
}

export interface Video {
  id: number;
  name: string;
  link: string;
  createdAt: string;
}

import { serverMessage, t } from './i18n';

const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? '').trim().replace(/\/+$/, '');
const ADMIN_KEY = (process.env.EXPO_PUBLIC_ADMIN_KEY ?? '').trim();
const TIMEOUT_MS = 15_000;

/** False while .env is missing or still holds the placeholders. */
export const isConfigured = [API_URL, ADMIN_KEY].every((v) => v !== '' && !v.includes('REPLACE'));

async function request<T>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  if (!isConfigured) throw new Error(t.notConnected);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  let result: (T & { code?: string; error?: string }) | null;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      headers: { Authorization: `Bearer ${ADMIN_KEY}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    result = await response.json().catch(() => null);
  } catch {
    throw new Error(t.networkError);
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok || !result) {
    throw new Error(
      result?.error ? serverMessage(result.code, result.error) : t.serverError(response.status),
    );
  }
  return result;
}

const byEmail = (email: string) => `/users?email=${encodeURIComponent(email)}`;

export const registerUser = async (email: string) =>
  (await request<{ user: User }>('POST', '/users', { email })).user;

export const findUser = async (email: string) =>
  (await request<{ user: User }>('GET', byEmail(email))).user;

export const deleteUser = async (email: string) =>
  (await request<{ email: string }>('DELETE', byEmail(email))).email;

export const addVideo = async (name: string, link: string) =>
  (await request<{ video: Video }>('POST', '/videos', { name, link })).video;
