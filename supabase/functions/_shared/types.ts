/**
 * Play+ shared domain model.
 *
 * This file is imported by the server (Supabase Edge Function / Node dev server)
 * and by the React client (via the `@shared/*` alias). It must stay free of
 * runtime-specific imports.
 */

export type MediaType = 'movie' | 'tv';

export interface Genre {
  id: number;
  name: string;
}

export interface MediaSummary {
  id: number;
  type: MediaType;
  title: string;
  overview: string;
  posterPath: string | null;
  backdropPath: string | null;
  releaseDate: string | null;
  year: number | null;
  rating: number | null;
  voteCount: number | null;
  genreIds: number[];
  originalLanguage: string | null;
}

export interface CastMember {
  id: number;
  name: string;
  character: string;
  profilePath: string | null;
}

export interface CrewMember {
  id: number;
  name: string;
  job: string;
}

export interface Video {
  key: string;
  name: string;
  site: 'YouTube' | 'Vimeo';
  type: string;
  official: boolean;
}

export interface SeasonSummary {
  seasonNumber: number;
  name: string;
  overview: string;
  episodeCount: number;
  airDate: string | null;
  posterPath: string | null;
}

export interface Episode {
  id: number;
  seasonNumber: number;
  episodeNumber: number;
  name: string;
  overview: string;
  stillPath: string | null;
  airDate: string | null;
  runtime: number | null;
  rating: number | null;
}

export interface SeasonDetail extends SeasonSummary {
  episodes: Episode[];
}

export interface MediaCollection {
  id: number;
  name: string;
  parts: MediaSummary[];
}

export interface MediaDetail extends MediaSummary {
  tagline: string | null;
  genres: Genre[];
  runtime: number | null;
  status: string | null;
  logoPath: string | null;
  imdbId: string | null;
  homepage: string | null;
  originCountry: string[];
  spokenLanguages: string[];
  companies: string[];
  networks: string[];
  cast: CastMember[];
  crew: CrewMember[];
  videos: Video[];
  seasons: SeasonSummary[];
  numberOfSeasons: number | null;
  numberOfEpisodes: number | null;
  similar: MediaSummary[];
  collection: MediaCollection | null;
  initialSeason: SeasonDetail | null;
}

export interface FeedRow {
  key: string;
  type: MediaType | 'mixed';
  items: MediaSummary[];
}

export interface HomeFeed {
  featured: MediaSummary[];
  rows: FeedRow[];
  source: 'filmpire-live' | 'catalog-db';
  syncedAt: string | null;
}

export interface Paged<T> {
  page: number;
  totalPages: number | null;
  hasMore: boolean;
  results: T[];
}

export interface WatchProvider {
  id: number;
  name: string;
  logoPath: string | null;
}

export interface WatchAvailability {
  region: string;
  link: string | null;
  flatrate: WatchProvider[];
  free: WatchProvider[];
  ads: WatchProvider[];
  rent: WatchProvider[];
  buy: WatchProvider[];
}

export type PlaybackKind = 'hls' | 'mp4' | 'embed';

export type AudioLanguageCode = 'es-419' | 'es-ES' | 'en' | 'pt' | 'original' | 'subtitled';

export interface ProviderCapabilities {
  supportsMovies: boolean;
  supportsSeries: boolean;
  supportsIframe: boolean;
  supportsHls: boolean;
  supportsAudioTracks: boolean;
  supportsSubtitles: boolean;
  supportsQualitySelection: boolean;
  supportedLanguages: AudioLanguageCode[];
  supportedQualities: string[];
}

export interface ProviderDescriptor {
  id: string;
  name: string;
  enabled: boolean;
  integrationType: 'iframe' | 'hls_api' | 'hybrid' | 'unverified';
  documentationUrl: string;
  authorizationStatus: 'verified' | 'unverified' | 'disabled';
  priority: number;
  lastHealthCheck: string | null;
  lastLatencyMs?: number | null;
  failedRequests: number;
  capabilities: ProviderCapabilities;
}

export interface UserPlaybackPreferences {
  preferredAudio: AudioLanguageCode;
  secondaryAudio: AudioLanguageCode;
  thirdAudio: AudioLanguageCode;
  preferredSubtitles: string;
  preferredQuality: string;
  preferredProvider: string;
  lastProvider?: string;
}

export interface PlaybackSource {
  id: string;
  providerId?: string;
  provider: string;
  kind: PlaybackKind;
  url: string;
  label: string;
  license: string;
  audioLanguage?: AudioLanguageCode;
  audioLabel?: string;
  availableQualities?: string[];
  availabilityStatus?: 'available' | 'unavailable';
  subtitles: { lang: string; label: string; url: string }[];
}

export interface PlaybackResponse {
  available: boolean;
  sources: PlaybackSource[];
  trailer: Video | null;
  resolvedLanguage?: AudioLanguageCode | null;
  availableLanguages?: AudioLanguageCode[];
  languageFallbackNotice?: string | null;
}

export interface ApiConfig {
  version: string;
  capabilities: {
    catalog: 'filmpire';
    tmdb: boolean;
    exactYearFilter: boolean;
    watchAvailability: boolean;
    localizedMetadata: boolean;
    catalogDb: boolean;
    playback: string[];
  };
  filters: BrowseFilterOptions;
}

export interface FilterOption {
  value: string;
  label: string;
}

export interface BrowseFilterOptions {
  movie: { genres: FilterOption[] };
  tv: { genres: FilterOption[] };
  sorts: FilterOption[];
  years: FilterOption[];
  languages: FilterOption[];
  providers: FilterOption[];
}

export interface BrowseQuery {
  type: MediaType;
  sort?: 'popular' | 'top_rated';
  genre?: string;
  years?: string;
  year?: number;
  language?: string;
  provider?: string;
  page?: number;
}

export type SearchMode = 'title' | 'keyword';

export interface ApiErrorBody {
  error: { code: string; message: string };
}
