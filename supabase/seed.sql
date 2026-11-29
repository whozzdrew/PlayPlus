-- Development seed: authorized playback sources for local testing.
--
-- These are Creative Commons (CC BY 3.0) Blender Foundation open movies,
-- streamed from public test CDNs, so the full playback/progress flow can be
-- exercised without any licensing concern. This is NOT a production catalog:
-- in production, rows are added for content you own or are licensed to stream.

insert into public.playback_sources (media_type, media_id, provider, kind, url, label, license, priority)
values
  ('movie', 10378, 'open-movies', 'hls', 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8', 'HD',
   'CC BY 3.0 — Blender Foundation (Big Buck Bunny)', 10),
  ('movie', 133701, 'open-movies', 'hls',
   'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8', 'HD',
   'CC BY 3.0 — Blender Foundation (Tears of Steel)', 10);
