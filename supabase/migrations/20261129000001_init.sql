-- Play+ initial schema
-- User data is scoped to viewer profiles owned by an auth user, enforced by RLS.
-- Catalog / cache / playback tables are server-managed (service role only).

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.media_type as enum ('movie', 'tv');
create type public.library_list as enum ('watchlist', 'favorite');
create type public.playback_kind as enum ('hls', 'mp4');

-- ---------------------------------------------------------------------------
-- Viewer profiles (several per account, Apple TV / streaming style)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  avatar_tone text not null default 'silver' check (avatar_tone in ('silver', 'graphite', 'ivory', 'slate', 'sand', 'steel')),
  language text not null default 'es' check (language in ('es', 'en')),
  region text not null default 'US' check (region ~ '^[A-Z]{2}$'),
  autoplay_next boolean not null default true,
  is_kids boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index profiles_user_id_idx on public.profiles (user_id);

-- Max 6 profiles per account.
create or replace function public.enforce_profile_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.profiles where user_id = new.user_id) >= 6 then
    raise exception 'profile_limit_reached' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger profiles_limit before insert on public.profiles
  for each row execute function public.enforce_profile_limit();

-- Ownership helper used by RLS on every profile-scoped table.
create or replace function public.owns_profile(p_profile_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = p_profile_id and user_id = auth.uid());
$$;
revoke all on function public.owns_profile(uuid) from public;
grant execute on function public.owns_profile(uuid) to authenticated;

-- Create a default profile for every new account.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (user_id, name)
  values (new.id, coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), split_part(new.email, '@', 1), 'Perfil'));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Library: watchlist + favorites (title snapshot avoids N+1 metadata lookups)
-- ---------------------------------------------------------------------------
create table public.library_items (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  list public.library_list not null,
  media_type public.media_type not null,
  media_id integer not null check (media_id > 0),
  title text not null,
  poster_path text,
  backdrop_path text,
  release_year smallint,
  rating numeric(3, 1),
  added_at timestamptz not null default now(),
  primary key (profile_id, list, media_type, media_id)
);
create index library_items_recent_idx on public.library_items (profile_id, list, added_at desc);

-- ---------------------------------------------------------------------------
-- Personal collections
-- ---------------------------------------------------------------------------
create table public.collections (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  description text check (char_length(description) <= 280),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index collections_profile_idx on public.collections (profile_id, updated_at desc);

create table public.collection_items (
  collection_id uuid not null references public.collections (id) on delete cascade,
  media_type public.media_type not null,
  media_id integer not null check (media_id > 0),
  title text not null,
  poster_path text,
  backdrop_path text,
  release_year smallint,
  rating numeric(3, 1),
  added_at timestamptz not null default now(),
  primary key (collection_id, media_type, media_id)
);

create or replace function public.owns_collection(p_collection_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.collections c join public.profiles p on p.id = c.profile_id
    where c.id = p_collection_id and p.user_id = auth.uid()
  );
$$;
revoke all on function public.owns_collection(uuid) from public;
grant execute on function public.owns_collection(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Watch progress / history (season = episode = 0 for movies)
-- ---------------------------------------------------------------------------
create table public.watch_progress (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  media_type public.media_type not null,
  media_id integer not null check (media_id > 0),
  season smallint not null default 0,
  episode smallint not null default 0,
  position_seconds integer not null default 0 check (position_seconds >= 0),
  duration_seconds integer not null default 0 check (duration_seconds >= 0),
  completed boolean not null default false,
  title text not null,
  episode_title text,
  poster_path text,
  backdrop_path text,
  still_path text,
  updated_at timestamptz not null default now(),
  primary key (profile_id, media_type, media_id, season, episode)
);
create index watch_progress_recent_idx on public.watch_progress (profile_id, updated_at desc);

-- Continue Watching: latest unfinished entry per title.
create or replace view public.continue_watching with (security_invoker = true) as
select distinct on (profile_id, media_type, media_id) *
from public.watch_progress
where completed = false and position_seconds > 30
order by profile_id, media_type, media_id, updated_at desc;

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();
create trigger collections_touch before update on public.collections for each row execute function public.touch_updated_at();
create trigger watch_progress_touch before update on public.watch_progress for each row execute function public.touch_updated_at();

create or replace function public.touch_collection_from_item() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.collections set updated_at = now() where id = coalesce(new.collection_id, old.collection_id);
  return null;
end $$;
create trigger collection_items_touch after insert or delete on public.collection_items
  for each row execute function public.touch_collection_from_item();

-- ---------------------------------------------------------------------------
-- Row Level Security — user data
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.library_items enable row level security;
alter table public.collections enable row level security;
alter table public.collection_items enable row level security;
alter table public.watch_progress enable row level security;

create policy "profiles: owner read" on public.profiles for select to authenticated using (user_id = auth.uid());
create policy "profiles: owner insert" on public.profiles for insert to authenticated with check (user_id = auth.uid());
create policy "profiles: owner update" on public.profiles for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "profiles: owner delete" on public.profiles for delete to authenticated using (user_id = auth.uid());

create policy "library: owner all" on public.library_items for all to authenticated
  using (public.owns_profile(profile_id)) with check (public.owns_profile(profile_id));
create policy "collections: owner all" on public.collections for all to authenticated
  using (public.owns_profile(profile_id)) with check (public.owns_profile(profile_id));
create policy "collection items: owner all" on public.collection_items for all to authenticated
  using (public.owns_collection(collection_id)) with check (public.owns_collection(collection_id));
create policy "progress: owner all" on public.watch_progress for all to authenticated
  using (public.owns_profile(profile_id)) with check (public.owns_profile(profile_id));

-- ---------------------------------------------------------------------------
-- Catalog synchronization (server-managed; written by the `api` function)
-- ---------------------------------------------------------------------------
create table public.catalog_titles (
  media_type public.media_type not null,
  media_id integer not null,
  source text not null default 'filmpire',
  title text not null,
  overview text not null default '',
  poster_path text,
  backdrop_path text,
  release_date date,
  rating numeric(3, 1),
  genre_ids integer[] not null default '{}',
  original_language text,
  content_hash text not null,
  first_seen_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  search_vector tsvector generated always as (
    setweight(to_tsvector('simple', coalesce(title, '')), 'A') || setweight(to_tsvector('simple', coalesce(overview, '')), 'C')
  ) stored,
  primary key (media_type, media_id)
);
create index catalog_titles_first_seen_idx on public.catalog_titles (first_seen_at desc);
create index catalog_titles_search_idx on public.catalog_titles using gin (search_vector);

create table public.catalog_lists (
  list_key text not null,
  position smallint not null,
  media_type public.media_type not null,
  media_id integer not null,
  synced_at timestamptz not null default now(),
  primary key (list_key, position),
  foreign key (media_type, media_id) references public.catalog_titles (media_type, media_id) on delete cascade
);

create table public.catalog_sync_runs (
  id bigint generated always as identity primary key,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
  titles_seen integer not null default 0,
  titles_new integer not null default 0,
  titles_updated integer not null default 0,
  error text
);

create table public.api_cache (
  key text primary key,
  value jsonb not null,
  expires_at timestamptz not null
);
create index api_cache_expiry_idx on public.api_cache (expires_at);

-- ---------------------------------------------------------------------------
-- Authorized playback sources
-- Only streams Play+ is licensed (or otherwise permitted) to play belong here:
-- your own uploads, partner deliveries, public-domain or Creative Commons works.
-- ---------------------------------------------------------------------------
create table public.playback_sources (
  id uuid primary key default gen_random_uuid(),
  media_type public.media_type not null,
  media_id integer not null check (media_id > 0),
  season smallint not null default 0,
  episode smallint not null default 0,
  provider text not null,
  kind public.playback_kind not null,
  url text not null check (url ~ '^https://'),
  label text not null default 'HD',
  license text not null,
  regions text[] check (regions is null or array_length(regions, 1) > 0),
  subtitles jsonb not null default '[]'::jsonb,
  active boolean not null default true,
  priority smallint not null default 0,
  created_at timestamptz not null default now()
);
create index playback_sources_lookup_idx on public.playback_sources (media_type, media_id, season, episode) where active;

-- Server-managed tables: RLS on, no client policies => only service role can access.
alter table public.catalog_titles enable row level security;
alter table public.catalog_lists enable row level security;
alter table public.catalog_sync_runs enable row level security;
alter table public.api_cache enable row level security;
alter table public.playback_sources enable row level security;
