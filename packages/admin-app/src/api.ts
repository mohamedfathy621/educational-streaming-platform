import { File, UploadType } from 'expo-file-system';

import { serverMessage, t } from './i18n';

export interface User {
  email: string;
  code: string;
  createdAt: string;
}

export interface VideoSummary {
  id: number;
  name: string;
}

const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? '').trim().replace(/\/+$/, '');
const ADMIN_KEY = (process.env.EXPO_PUBLIC_ADMIN_KEY ?? '').trim();
const TIMEOUT_MS = 15_000;

/** False while .env is missing or still holds the placeholders. */
export const isConfigured = [API_URL, ADMIN_KEY].every((v) => v !== '' && !v.includes('REPLACE'));

async function request<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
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
  (await request<{ video: VideoSummary }>('POST', '/videos', { name, link })).video;

export const listVideos = (query: string, cursor: number | null) =>
  request<{ videos: VideoSummary[]; nextCursor: number | null }>(
    'GET',
    `/videos?query=${encodeURIComponent(query)}${cursor === null ? '' : `&cursor=${cursor}`}`,
  );

export const renameVideo = async (id: number, name: string) =>
  (await request<{ video: VideoSummary }>('PATCH', `/videos/${id}`, { name })).video;

export const deleteVideo = (id: number) => request<{ id: number }>('DELETE', `/videos/${id}`);

/**
 * Sends a file straight to the Backblaze bucket, using a temporary link from the Worker,
 * and returns the link to save with addVideo.
 */
export async function uploadVideo(
  video: { uri: string; fileName: string; size: number; mimeType?: string },
  onPercent: (percent: number) => void,
  signal: AbortSignal,
): Promise<string> {
  const { fileName, size, mimeType } = video;
  const { uploadUrl, contentType, link } = await request<{
    uploadUrl: string;
    contentType: string;
    link: string;
  }>('POST', '/videos/uploads', { fileName, size, mimeType });
  if (signal.aborted) throw new Error(t.uploadCanceled);

  let status: number;
  try {
    const response = await new File(video.uri).upload(uploadUrl, {
      httpMethod: 'PUT',
      uploadType: UploadType.BINARY_CONTENT,
      headers: { 'Content-Type': contentType },
      onProgress: ({ bytesSent }) => onPercent(Math.min(100, Math.floor((bytesSent / size) * 100))),
      signal,
    });
    status = response.status;
  } catch {
    throw new Error(t.uploadInterrupted);
  }
  if (status === 401 || status === 403) throw new Error(t.uploadDenied);
  if (status < 200 || status > 299) throw new Error(t.uploadFailed(status));
  return link;
}
