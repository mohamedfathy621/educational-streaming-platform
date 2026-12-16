import * as Application from 'expo-application';

import type { Session } from './session';

const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? '').trim().replace(/\/+$/, '');
const TIMEOUT_MS = 15_000;

/** The server answered and refused this login, as opposed to being unreachable or failing. */
export class LoginRejectedError extends Error {
  constructor(
    message: string,
    readonly status: 401 | 403,
  ) {
    super(message);
  }
}

async function post(path: string, session: Session): Promise<void> {
  if (API_URL === '' || API_URL.includes('REPLACE')) {
    throw new Error('The app is not connected to a server yet');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  let body: { error?: string } | null;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...session, deviceId: Application.getAndroidId() }),
      signal: controller.signal,
    });
    body = await response.json().catch(() => null);
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  } finally {
    clearTimeout(timer);
  }
  // Requiring our own error body avoids mistaking a network's block page for a refusal.
  if ((response.status === 401 || response.status === 403) && body?.error) {
    throw new LoginRejectedError(body.error, response.status);
  }
  if (!response.ok || !body) throw new Error(body?.error ?? `Server error (${response.status})`);
}

/**
 * Links the account to this phone. Fails if it is linked to another one.
 * Also used at startup to check that a saved login is still valid.
 */
export const login = (session: Session) => post('/login', session);

/** Unlinks this phone so the account can be used on another one. */
export const logout = (session: Session) => post('/logout', session);
