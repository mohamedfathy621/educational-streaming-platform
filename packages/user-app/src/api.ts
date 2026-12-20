import * as Application from 'expo-application';

import { serverMessage, t } from './i18n';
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

export interface VideoSummary {
  id: number;
  name: string;
}

export interface VideoPage {
  videos: VideoSummary[];
  /** Pass to searchVideos for the next page. null on the last page. */
  nextCursor: number | null;
}

async function post<T>(path: string, session: Session, extra?: object): Promise<T> {
  if (API_URL === '' || API_URL.includes('REPLACE')) {
    throw new Error(t.notConnected);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  let body: (T & { code?: string; error?: string }) | null;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...extra, ...session, deviceId: Application.getAndroidId() }),
      signal: controller.signal,
    });
    body = await response.json().catch(() => null);
  } catch {
    throw new Error(t.networkError);
  } finally {
    clearTimeout(timer);
  }
  // Requiring our own error body avoids mistaking a network's block page for a refusal.
  if ((response.status === 401 || response.status === 403) && body?.error) {
    throw new LoginRejectedError(serverMessage(body.code, body.error), response.status);
  }
  if (!response.ok || !body) {
    throw new Error(
      body?.error ? serverMessage(body.code, body.error) : t.serverError(response.status),
    );
  }
  return body;
}

/**
 * Links the account to this phone. Fails if it is linked to another one.
 * Also used at startup to check that a saved login is still valid.
 */
export const login = async (session: Session) => {
  await post('/login', session);
};

/** Unlinks this phone so the account can be used on another one. */
export const logout = async (session: Session) => {
  await post('/logout', session);
};

/**
 * What the video player loads for a video. The Worker streams it from storage and
 * checks the login sent in these headers on every request the player makes.
 */
export const streamSource = (session: Session, videoId: number) => ({
  uri: `${API_URL}/videos/${videoId}/stream`,
  headers: {
    'X-User-Email': session.email,
    'X-User-Code': session.code,
    'X-Device-Id': Application.getAndroidId(),
  },
});

/** One page of videos, newest first. query matches any part of the name. */
export const searchVideos = (session: Session, query: string, cursor: number | null) =>
  post<VideoPage>('/videos/search', session, { query, cursor });
