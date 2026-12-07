import { setTimeout as sleep } from 'node:timers/promises';

export interface DownloadOptions {
  maxAttempts?: number;
  timeoutMs?: number;
  delayMs?: number;
  fetcher?: typeof fetch;
  wait?: (ms: number) => Promise<void>;
}

export interface DownloadedImage {
  url: string;
  contentType: string;
  data: Buffer;
}

const MAX_IMAGE_SIZE = 10 * 1024 * 1024;

const ALLOWED_CONTENT_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

class DownloadError extends Error {
  constructor(
    message: string,
    public readonly retryable: boolean,
    public readonly retryAfterMs = 0,
  ) {
    super(message);
    this.name = 'DownloadError';
  }
}

export function validateImageUrl(value: string): string {
  const url = new URL(value);

  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'imgproxy.blix.pl' ||
    url.username ||
    url.password ||
    url.port
  ) {
    throw new Error('Unsupported image URL');
  }

  url.hash = '';

  return url.href;
}

export function parseRetryAfter(value: string | null, now = Date.now()): number {
  if (!value) return 0;

  if (/^\d+$/.test(value.trim())) {
    return Number(value) * 1000;
  }

  const timestamp = Date.parse(value);

  return Number.isFinite(timestamp) ? Math.max(0, timestamp - now) : 0;
}

async function readImage(response: Response): Promise<Buffer> {
  const contentLength = Number(response.headers.get('content-length'));

  if (contentLength > MAX_IMAGE_SIZE) {
    await response.body?.cancel();
    throw new DownloadError('Image exceeds 10 MB', false);
  }

  if (!response.body) {
    throw new DownloadError('Empty image response', true);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();

      if (done) break;

      size += value.byteLength;

      if (size > MAX_IMAGE_SIZE) {
        await reader.cancel();
        throw new DownloadError('Image exceeds 10 MB', false);
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (size === 0) {
    throw new DownloadError('Empty image response', true);
  }

  return Buffer.concat(chunks);
}

export async function downloadImage(
  imageUrl: string,
  options: DownloadOptions = {},
): Promise<DownloadedImage> {
  const url = validateImageUrl(imageUrl);

  const {
    maxAttempts = 3,
    timeoutMs = 15_000,
    delayMs = 2000,
    fetcher = fetch,
    wait = sleep,
  } = options;

  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error('maxAttempts must be a positive integer');
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    await wait(delayMs);

    try {
      const response = await fetcher(url, {
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'User-Agent': 'PromoStudentCourse/0.1',
          Accept: 'image/*',
        },
      });

      if (!response.ok) {
        const retryable =
          response.status === 408 || response.status === 429 || response.status >= 500;

        const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'));

        await response.body?.cancel();

        throw new DownloadError(`HTTP ${response.status}`, retryable, retryAfterMs);
      }

      const contentType = (response.headers.get('content-type') ?? '')
        .split(';')[0]
        .trim()
        .toLowerCase();

      if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
        await response.body?.cancel();

        throw new DownloadError(`Unsupported content type: ${contentType}`, false);
      }

      const data = await readImage(response);

      return {
        url,
        contentType,
        data,
      };
    } catch (error) {
      const retryable = !(error instanceof DownloadError) || error.retryable;

      if (!retryable || attempt === maxAttempts) {
        if (error instanceof DownloadError && error.retryAfterMs > 0) {
          await wait(error.retryAfterMs);
        }

        throw error;
      }

      const backoff = delayMs * 2 ** (attempt - 1);

      const retryAfter = error instanceof DownloadError ? error.retryAfterMs : 0;

      await wait(Math.max(backoff, retryAfter));
    }
  }

  throw new Error('Image download failed');
}
