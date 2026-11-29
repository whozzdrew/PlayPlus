/**
 * Runtime-agnostic environment access (Deno on Supabase Edge, Node in dev/tests).
 */
declare const Deno: { env: { get(name: string): string | undefined } } | undefined;

export function env(name: string): string | undefined {
  try {
    if (typeof Deno !== 'undefined' && Deno?.env) {
      const v = Deno.env.get(name);
      if (v !== undefined && v !== '') return v;
    }
  } catch {
    // Deno.env may throw without --allow-env; fall through.
  }
  const p = (globalThis as { process?: { env: Record<string, string | undefined> } }).process;
  const v = p?.env?.[name];
  return v === '' ? undefined : v;
}

export const config = {
  get filmpireBaseUrl() {
    return (env('FILMPIRE_BASE_URL') ?? 'https://www.filmpire.cc').replace(/\/$/, '');
  },
  get userAgent() {
    return env('UPSTREAM_USER_AGENT') ?? 'PlayPlus/0.1 (+https://github.com/whozzdrew/PlayPlus)';
  },
  get tmdbApiKey() {
    return env('TMDB_API_KEY');
  },
  get tmdbReadToken() {
    return env('TMDB_READ_ACCESS_TOKEN');
  },
  get hasTmdb() {
    return Boolean(this.tmdbApiKey || this.tmdbReadToken);
  },
  get supabaseUrl() {
    return env('SUPABASE_URL');
  },
  get supabaseServiceRoleKey() {
    return env('SUPABASE_SERVICE_ROLE_KEY');
  },
  get hasDb() {
    return Boolean(this.supabaseUrl && this.supabaseServiceRoleKey);
  },
  get syncSecret() {
    return env('SYNC_SECRET');
  },
};
