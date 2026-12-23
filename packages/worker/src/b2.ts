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
 * the "S3 URL" that the Backblaze website shows for a file, and linkForKey's result.
 */
export function objectKeyFromLink(link: string, env: B2Env): string | null {
  const bucket = env.B2_BUCKET ?? '';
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
  } else if (
    (/^s3\.[^.]+\.backblazeb2\.com$/.test(host) || url.origin === endpointOf(env)) &&
    path.startsWith(`/${bucket}/`)
  ) {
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

const endpointOf = (env: B2Env) => (env.B2_S3_ENDPOINT ?? '').replace(/\/+$/, '');

/** The S3 URL of a file in the bucket. The bucket is private, so it only works when signed. */
export function linkForKey(env: B2Env, key: string): string {
  const path = [env.B2_BUCKET ?? '', ...key.split('/')].map(encodeURIComponent).join('/');
  return `${endpointOf(env)}/${path}`;
}

function clientFor(env: Required<B2Env>): AwsClient {
  return new AwsClient({
    accessKeyId: env.B2_KEY_ID,
    secretAccessKey: env.B2_APPLICATION_KEY,
    service: 's3',
    region: new URL(endpointOf(env)).hostname.match(REGION_PATTERN)?.[1] ?? 'us-east-1',
  });
}

/** Fetches part or all of a file from the private bucket, passing the player's Range on. */
export function fetchFromB2(
  env: Required<B2Env>,
  key: string,
  method: 'GET' | 'HEAD',
  range: string | null,
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (range) headers.Range = range;
  return clientFor(env).fetch(linkForKey(env, key), { method, headers });
}

/** A temporary link that lets its holder upload this one file, straight to B2. */
export async function signUpload(
  env: Required<B2Env>,
  key: string,
  expiresInSeconds: number,
): Promise<string> {
  const url = new URL(linkForKey(env, key));
  url.searchParams.set('X-Amz-Expires', String(expiresInSeconds));
  const signed = await clientFor(env).sign(url.toString(), {
    method: 'PUT',
    aws: { signQuery: true },
  });
  return signed.url;
}

const MAX_VERSIONS = 20;

/**
 * Deletes a file for good. A plain S3 delete only hides a file in B2, and hidden files
 * still use paid storage, so each stored version is deleted by its id. Returns the
 * failing status, or null when the file is gone (or was never there).
 */
export async function deleteFromB2(env: Required<B2Env>, key: string): Promise<number | null> {
  const client = clientFor(env);
  for (let i = 0; i < MAX_VERSIONS; i++) {
    const head = await client.fetch(linkForKey(env, key), { method: 'HEAD' });
    if (head.status === 404) return null;
    if (!head.ok) return head.status;

    const version = head.headers.get('x-amz-version-id');
    const url = new URL(linkForKey(env, key));
    if (version) url.searchParams.set('versionId', version);
    const deleted = await client.fetch(url.toString(), { method: 'DELETE' });
    if (!deleted.ok && deleted.status !== 404) return deleted.status;
    if (!version) return null;
  }
  return null;
}
