import { describe, expect, it, vi } from 'vitest';
import { downloadImage, parseRetryAfter, validateImageUrl } from './image-downloader.js';

const IMAGE_URL = 'https://imgproxy.blix.pl/test.jpg';

function imageResponse() {
  return new Response(new Uint8Array([255, 216, 255, 217]), {
    status: 200,
    headers: {
      'content-type': 'image/jpeg',
    },
  });
}

describe('validateImageUrl', () => {
  it('accepts HTTPS images from Blix', () => {
    expect(validateImageUrl(IMAGE_URL)).toBe(IMAGE_URL);
  });

  it('rejects HTTP URLs', () => {
    expect(() => validateImageUrl('http://imgproxy.blix.pl/test.jpg')).toThrow();
  });

  it('rejects external domains', () => {
    expect(() => validateImageUrl('https://example.com/image.jpg')).toThrow();
  });

  it('rejects URLs containing credentials', () => {
    expect(() => validateImageUrl('https://user:password@imgproxy.blix.pl/test.jpg')).toThrow();
  });
});

describe('parseRetryAfter', () => {
  it('converts seconds into milliseconds', () => {
    expect(parseRetryAfter('5')).toBe(5000);
  });

  it('supports HTTP dates', () => {
    const now = Date.parse('2026-12-07T12:00:00Z');

    expect(parseRetryAfter('Mon, 07 Dec 2026 12:00:10 GMT', now)).toBe(10_000);
  });

  it('returns zero for invalid values', () => {
    expect(parseRetryAfter('invalid')).toBe(0);
    expect(parseRetryAfter(null)).toBe(0);
  });
});

describe('downloadImage', () => {
  const wait = async (_ms: number) => {};

  it('respects Retry-After even when the final attempt fails', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const waitMock = vi.fn(async (_ms: number) => {});

    fetcher.mockImplementation(
      async () =>
        new Response(null, {
          status: 429,
          headers: { 'retry-after': '5' },
        }),
    );

    await expect(
      downloadImage(IMAGE_URL, {
        fetcher,
        wait: waitMock,
        maxAttempts: 1,
      }),
    ).rejects.toThrow('HTTP 429');

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(waitMock).toHaveBeenCalledWith(5000);
  });

  it('downloads a valid image response', async () => {
    const fetcher = vi.fn<typeof fetch>();
    fetcher.mockResolvedValueOnce(imageResponse());

    const result = await downloadImage(IMAGE_URL, {
      fetcher,
      wait,
    });

    expect(result.url).toBe(IMAGE_URL);
    expect(result.contentType).toBe('image/jpeg');
    expect(result.data.length).toBe(4);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('retries after a network error', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce(imageResponse());

    await downloadImage(IMAGE_URL, { fetcher, wait });

    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('retries after HTTP 503', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(imageResponse());

    await downloadImage(IMAGE_URL, { fetcher, wait });

    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('respects Retry-After after HTTP 429', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const waitMock = vi.fn(async (_ms: number) => {});

    fetcher
      .mockResolvedValueOnce(
        new Response(null, {
          status: 429,
          headers: { 'retry-after': '5' },
        }),
      )
      .mockResolvedValueOnce(imageResponse());

    await downloadImage(IMAGE_URL, {
      fetcher,
      wait: waitMock,
    });

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(waitMock).toHaveBeenCalledWith(5000);
  });

  it('does not retry HTTP 404', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockResolvedValueOnce(new Response(null, { status: 404 }));

    await expect(downloadImage(IMAGE_URL, { fetcher, wait })).rejects.toThrow('HTTP 404');

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('stops after the maximum number of attempts', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockRejectedValue(new Error('Network error'));

    await expect(
      downloadImage(IMAGE_URL, {
        fetcher,
        wait,
        maxAttempts: 3,
      }),
    ).rejects.toThrow('Network error');

    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('rejects responses that are not images', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockResolvedValueOnce(
      new Response('<html>Error</html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    );

    await expect(downloadImage(IMAGE_URL, { fetcher, wait })).rejects.toThrow(
      'Unsupported content type',
    );

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('rejects images exceeding the size limit', async () => {
    const fetcher = vi.fn<typeof fetch>();

    fetcher.mockResolvedValueOnce(
      new Response(new Uint8Array([1]), {
        headers: {
          'content-type': 'image/jpeg',
          'content-length': String(11 * 1024 * 1024),
        },
      }),
    );

    await expect(downloadImage(IMAGE_URL, { fetcher, wait })).rejects.toThrow(
      'Image exceeds 10 MB',
    );
  });
});
