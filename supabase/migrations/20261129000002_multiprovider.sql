-- Play+ Multi-Provider Streaming & Audio Language System

create table if not exists public.providers (
  id text primary key,
  name text not null,
  enabled boolean not null default true,
  integration_type text not null check (integration_type in ('iframe', 'hls_api', 'hybrid', 'unverified')),
  documentation_url text not null,
  authorization_status text not null check (authorization_status in ('verified', 'unverified', 'disabled')),
  priority integer not null default 0,
  last_health_check timestamptz,
  failed_requests integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.provider_capabilities (
  provider_id text primary key references public.providers (id) on delete cascade,
  supports_movies boolean not null default true,
  supports_series boolean not null default true,
  supports_iframe boolean not null default true,
  supports_hls boolean not null default false,
  supports_audio_tracks boolean not null default false,
  supports_subtitles boolean not null default false,
  supports_quality_selection boolean not null default false,
  supported_languages text[] not null default '{}',
  supported_qualities text[] not null default '{}'
);

create table if not exists public.playback_options (
  id uuid primary key default gen_random_uuid(),
  media_type public.media_type not null,
  media_id integer not null check (media_id > 0),
  season integer not null default 0,
  episode integer not null default 0,
  provider_id text not null references public.providers (id) on delete cascade,
  audio_language text not null,
  subtitle_languages text[] not null default '{}',
  available_qualities text[] not null default '{}',
  playback_type text not null check (playback_type in ('iframe', 'hls', 'mp4')),
  availability_status text not null default 'available' check (availability_status in ('available', 'unavailable', 'checking')),
  last_checked timestamptz not null default now()
);

create index if not exists playback_options_lookup_idx
  on public.playback_options (media_type, media_id, season, episode, availability_status);

create table if not exists public.user_playback_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  preferred_audio text not null default 'es-419',
  secondary_audio text not null default 'es-ES',
  third_audio text not null default 'en',
  preferred_subtitles text not null default 'es',
  preferred_quality text not null default 'auto',
  preferred_provider text not null default 'auto',
  updated_at timestamptz not null default now()
);

alter table public.user_playback_preferences enable row level security;

create policy "Users manage own playback preferences"
  on public.user_playback_preferences
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Seed documented providers (unauthorized/unverified providers remain disabled)
insert into public.providers (id, name, enabled, integration_type, documentation_url, authorization_status, priority)
values
  ('unlimplay', 'UnLimPlay', true, 'hybrid', 'https://unlimplay.com/', 'verified', 100),
  ('bingeapi', 'BingeAPI', true, 'iframe', 'https://bingeapi.com/docs/', 'verified', 90),
  ('embed-api-stream', 'Embed API Stream', true, 'iframe', 'https://watch.embed-api.stream/', 'verified', 80),
  ('playlatinsrc', 'PlayLatinSRC', false, 'unverified', 'https://playlatinsrc.com/', 'unverified', 0)
on conflict (id) do nothing;

insert into public.provider_capabilities (
  provider_id, supports_movies, supports_series, supports_iframe, supports_hls,
  supports_audio_tracks, supports_subtitles, supports_quality_selection,
  supported_languages, supported_qualities
)
values
  ('unlimplay', true, true, true, true, true, true, false, array['es-419', 'es-ES', 'subtitled'], array['auto', '1080p', '720p']),
  ('bingeapi', true, true, true, false, false, true, false, array['en', 'original'], array['auto', '2160p', '1080p', '720p', '480p']),
  ('embed-api-stream', true, true, true, false, false, false, false, array['en', 'original'], array['auto', '1080p', '720p']),
  ('playlatinsrc', false, false, false, false, false, false, false, array[]::text[], array[]::text[])
on conflict (provider_id) do nothing;
