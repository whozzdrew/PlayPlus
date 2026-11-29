import { describe, expect, it } from 'vitest';
import { createApp } from '../supabase/functions/_shared/app';

describe('Play+ API routes', () => {
  const app = createApp();

  it('GET /api/health returns ok', async () => {
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; version: string };
    expect(body.ok).toBe(true);
    expect(body.version).toBeTruthy();
  });

  it('GET /api/config exposes capabilities and filters without secrets', async () => {
    const res = await app.request('/api/config');
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('SERVICE_ROLE');
    const body = JSON.parse(text) as { capabilities: { catalog: string }; filters: { movie: { genres: unknown[] } } };
    expect(body.capabilities.catalog).toBe('filmpire');
    expect(body.filters.movie.genres.length).toBeGreaterThan(10);
  });

  it('GET /api/search rejects empty queries with 400', async () => {
    const res = await app.request('/api/search?q=');
    expect(res.status).toBe(400);
  });

  it('POST /api/sync requires x-sync-secret', async () => {
    const res = await app.request('/api/sync', { method: 'POST' });
    expect(res.status).toBe(401);
  });

  it('GET /api/title/movie/27205/playback prioritizes Español latino (FacilitoPlay -> UnLimPlay) and exposes English fallback', async () => {
    const res = await app.request('/api/title/movie/27205/playback');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      available: boolean;
      resolvedLanguage: string;
      sources: Array<{ id: string; url: string; audioLanguage?: string }>;
    };
    expect(body.available).toBe(true);
    expect(body.resolvedLanguage).toBe('es-419');
    expect(body.sources[0]?.id).toBe('facilitoplay-embed');
    expect(body.sources.some((s) => s.id === 'unlimplay-embed')).toBe(true);
    expect(body.sources.some((s) => s.id === 'bingeapi-server' && s.url.includes('bingeapi.st/embed/movie/27205'))).toBe(true);
    expect(body.sources.some((s) => s.id === 'embedwave-server' && s.url.includes('embedwave.cc/embed/movie/27205'))).toBe(true);
    expect(body.sources.some((s) => s.id === 'embed-api-stream-server' && s.url.includes('watch.embed-api.stream/embed/movie/27205'))).toBe(true);
  });

  it('GET /api/providers lists registry and blocks enabling unverified providers', async () => {
    const listRes = await app.request('/api/providers');
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { providers: Array<{ id: string; enabled: boolean; authorizationStatus: string }> };
    const playlatin = listBody.providers.find((p) => p.id === 'playlatinsrc');
    expect(playlatin?.enabled).toBe(false);
    expect(playlatin?.authorizationStatus).toBe('unverified');

    const toggleRes = await app.request('/api/providers/playlatinsrc/toggle', { method: 'POST' });
    expect(toggleRes.status).toBe(403);
  });
});
