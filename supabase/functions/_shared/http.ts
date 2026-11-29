export class UpstreamError extends Error {
  readonly status: number;
  readonly upstream: string;
  constructor(upstream: string, status: number, message: string) {
    super(message);
    this.name = 'UpstreamError';
    this.status = status;
    this.upstream = upstream;
  }
}

export class NotFoundError extends Error {
  constructor(message = 'Not found') {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

interface FetchOptions extends RequestInit {
  timeoutMs?: number;
  retries?: number;
  upstream: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * fetch() with timeout, bounded retries on network errors / 5xx / 429,
 * and typed errors so route handlers can map failures to HTTP responses.
 */
export async function fetchWithRetry(url: string, opts: FetchOptions): Promise<Response> {
  const { timeoutMs = 9000, retries = 1, upstream, ...init } = opts;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 404) {
        throw new NotFoundError(`${upstream}: resource not found`);
      }
      if (res.status >= 500 || res.status === 429) {
        lastErr = new UpstreamError(upstream, res.status, `${upstream} responded ${res.status}`);
        if (attempt < retries) {
          await sleep(300 * (attempt + 1));
          continue;
        }
        throw lastErr;
      }
      if (!res.ok) {
        throw new UpstreamError(upstream, res.status, `${upstream} responded ${res.status}`);
      }
      return res;
    } catch (err) {
      if (err instanceof NotFoundError || (err instanceof UpstreamError && err.status < 500 && err.status !== 429)) {
        throw err;
      }
      lastErr = err;
      if (attempt < retries) {
        await sleep(300 * (attempt + 1));
        continue;
      }
    }
  }
  if (lastErr instanceof UpstreamError) throw lastErr;
  throw new UpstreamError(upstream, 503, `${upstream} unreachable: ${(lastErr as Error)?.message ?? 'unknown error'}`);
}
