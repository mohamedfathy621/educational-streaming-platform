import { AwsClient } from 'aws4fetch';

/** Backblaze B2 settings. The keys are secrets; endpoint and bucket are in wrangler.toml. */
export interface B2Env {
  B2_S3_ENDPOINT?: string;
  B2_BUCKET?: string;
  B2_KEY_ID?: string;
  B2_APPLICATION_KEY?: string;
}

const isSet = (value: string | undefined): value is string =>
  value !== undefined && value !== '' && !value.includes('REPLACE');

export function isB2Configured(env: B2Env): boolean {
  return [env.B2_S3_ENDPOINT, env.B2_BUCKET, env.B2_KEY_ID, env.B2_APPLICATION_KEY].every(isSet);
}

/**
 * Finds the file name inside the bucket from a link copied from Backblaze, or null if
 * the link is not a file in this bucket. Accepts the "Friendly URL" and both forms of
 * the "S3 URL" that the Backblaze website shows for a file.
 */
export function objectKeyFromLink(link: string, bucket: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const path = url.pathname;
  let encodedKey: string | null = null;
  let plusIsSpace = false;

  if (/^f\d+\.backblazeb2\.com$/.test(host) && path.startsWith(`/file/${bucket}/`)) {
    // https://f003.backblazeb2.com/file/BUCKET/name.mp4
    encodedKey = path.slice(`/file/${bucket}/`.length);
    plusIsSpace = true; // Backblaze writes spaces as + in these links.
  } else if (host.match(/^(.+)\.s3\.[^.]+\.backblazeb2\.com$/)?.[1] === bucket.toLowerCase()) {
    // https://BUCKET.s3.REGION.backblazeb2.com/name.mp4
    encodedKey = path.slice(1);
  } else if (/^s3\.[^.]+\.backblazeb2\.com$/.test(host) && path.startsWith(`/${bucket}/`)) {
    // https://s3.REGION.backblazeb2.com/BUCKET/name.mp4
    encodedKey = path.slice(`/${bucket}/`.length);
  }
  if (!encodedKey) return null;

  try {
    return decodeURIComponent(plusIsSpace ? encodedKey.replace(/\+/g, ' ') : encodedKey);
  } catch {
    return null;
  }
}

const REGION_PATTERN = /^s3\.([^.]+)\.backblazeb2\.com$/;

/** Fetches part or all of a file from the private bucket, passing the player's Range on. */
export function fetchFromB2(
  env: Required<B2Env>,
  key: string,
  method: 'GET' | 'HEAD',
  range: string | null,
): Promise<Response> {
  const endpoint = env.B2_S3_ENDPOINT.replace(/\/+$/, '');
  const region = new URL(endpoint).hostname.match(REGION_PATTERN)?.[1] ?? 'us-east-1';
  const client = new AwsClient({
    accessKeyId: env.B2_KEY_ID,
    secretAccessKey: env.B2_APPLICATION_KEY,
    service: 's3',
    region,
  });
  const path = [env.B2_BUCKET, ...key.split('/')].map(encodeURIComponent).join('/');
  const headers: Record<string, string> = {};
  if (range) headers.Range = range;
  return client.fetch(`${endpoint}/${path}`, { method, headers });
}
