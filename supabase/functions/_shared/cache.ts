/**
 * Two-tier cache:
 *  1. In-process LRU with TTL (fast, per instance).
 *  2. Optional persistent tier (Supabase `api_cache` table) so cold-started
 *     Edge Function instances don't hammer upstream providers.
 * Concurrent requests for the same key share a single in-flight promise.
 */

export interface PersistentCache {
  get(key: string): Promise<unknown | undefined>;
  set(key: string, value: unknown, ttlSeconds: number): Promise<void>;
}

interface Entry {
  value: unknown;
  expiresAt: number;
}

export class TtlCache {
  private store = new Map<string, Entry>();
  private inflight = new Map<string, Promise<unknown>>();
  private readonly maxEntries: number;
  private persistent: PersistentCache | null = null;

  constructor(maxEntries = 500) {
    this.maxEntries = maxEntries;
  }

  setPersistent(p: PersistentCache | null) {
    this.persistent = p;
  }

  get<T>(key: string): T | undefined {
    const e = this.store.get(key);
    if (!e) return undefined;
    if (e.expiresAt < Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    // refresh LRU position
    this.store.delete(key);
    this.store.set(key, e);
    return e.value as T;
  }

  set(key: string, value: unknown, ttlSeconds: number) {
    if (this.store.size >= this.maxEntries) {
      const oldest = this.store.keys().next().value;
      if (oldest !== undefined) this.store.delete(oldest);
    }
    this.store.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  clear() {
    this.store.clear();
    this.inflight.clear();
  }

  async wrap<T>(key: string, ttlSeconds: number, loader: () => Promise<T>): Promise<T> {
    const hit = this.get<T>(key);
    if (hit !== undefined) return hit;
    const pending = this.inflight.get(key);
    if (pending) return pending as Promise<T>;

    const p = (async () => {
      if (this.persistent) {
        try {
          const stored = await this.persistent.get(key);
          if (stored !== undefined) {
            this.set(key, stored, Math.min(ttlSeconds, 300));
            return stored as T;
          }
        } catch {
          // persistent tier is best-effort
        }
      }
      const value = await loader();
      this.set(key, value, ttlSeconds);
      if (this.persistent) {
        this.persistent.set(key, value, ttlSeconds).catch(() => undefined);
      }
      return value;
    })();
    this.inflight.set(key, p);
    try {
      return await p;
    } finally {
      this.inflight.delete(key);
    }
  }
}

export const cache = new TtlCache(800);

export const TTL = {
  home: 15 * 60,
  browse: 30 * 60,
  detail: 6 * 60 * 60,
  season: 6 * 60 * 60,
  search: 10 * 60,
  providers: 12 * 60 * 60,
  playback: 5 * 60,
} as const;
