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

  it('GET /api/search rejects short queries with 400', async () => {
    const res = await app.request('/api/search?q=a');
    expect(res.status).toBe(400);
  });

  it('POST /api/sync requires x-sync-secret', async () => {
    const res = await app.request('/api/sync', { method: 'POST' });
    expect(res.status).toBe(401);
  });

  it('GET /api/title/movie/27205/playback returns structured response', async () => {
    const res = await app.request('/api/title/movie/27205/playback');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { available: boolean; sources: unknown[] };
    expect(typeof body.available).toBe('boolean');
    expect(Array.isArray(body.sources)).toBe(true);
  });
});
