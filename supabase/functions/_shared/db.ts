/**
 * Service-role database access for server-managed tables.
 * Only available when SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are present
 * (automatically injected on Supabase Edge Functions).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { PersistentCache } from './cache.ts';
import { config } from './env.ts';

let client: SupabaseClient | null | undefined;

export function adminDb(): SupabaseClient | null {
  if (client !== undefined) return client;
  client = config.hasDb
    ? createClient(config.supabaseUrl!, config.supabaseServiceRoleKey!, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : null;
  return client;
}

export function dbPersistentCache(db: SupabaseClient): PersistentCache {
  return {
    async get(key) {
      const { data, error } = await db
        .from('api_cache')
        .select('value, expires_at')
        .eq('key', key)
        .gt('expires_at', new Date().toISOString())
        .maybeSingle();
      if (error || !data) return undefined;
      return data.value;
    },
    async set(key, value, ttlSeconds) {
      await db.from('api_cache').upsert({
        key,
        value,
        expires_at: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
      });
    },
  };
}
