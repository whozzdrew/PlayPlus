/** Catalog filter vocabulary supported by the Filmpire listing pages (labels are localized client-side). */
import type { BrowseFilterOptions } from './types.ts';

export const GENRE_LABELS: Record<number, { es: string; en: string }> = {
  28: { es: 'Acción', en: 'Action' },
  12: { es: 'Aventura', en: 'Adventure' },
  16: { es: 'Animación', en: 'Animation' },
  35: { es: 'Comedia', en: 'Comedy' },
  80: { es: 'Crimen', en: 'Crime' },
  99: { es: 'Documental', en: 'Documentary' },
  18: { es: 'Drama', en: 'Drama' },
  10751: { es: 'Familia', en: 'Family' },
  14: { es: 'Fantasía', en: 'Fantasy' },
  36: { es: 'Historia', en: 'History' },
  27: { es: 'Terror', en: 'Horror' },
  10402: { es: 'Música', en: 'Music' },
  9648: { es: 'Misterio', en: 'Mystery' },
  10749: { es: 'Romance', en: 'Romance' },
  878: { es: 'Ciencia ficción', en: 'Science Fiction' },
  10770: { es: 'Película de TV', en: 'TV Movie' },
  53: { es: 'Suspense', en: 'Thriller' },
  10752: { es: 'Bélica', en: 'War' },
  37: { es: 'Western', en: 'Western' },
  10759: { es: 'Acción y aventura', en: 'Action & Adventure' },
  10762: { es: 'Infantil', en: 'Kids' },
  10763: { es: 'Noticias', en: 'News' },
  10764: { es: 'Reality', en: 'Reality' },
  10765: { es: 'Sci-Fi y fantasía', en: 'Sci-Fi & Fantasy' },
  10766: { es: 'Telenovela', en: 'Soap' },
  10767: { es: 'Entrevistas', en: 'Talk' },
  10768: { es: 'Guerra y política', en: 'War & Politics' },
};

const MOVIE_GENRES = [28, 12, 16, 35, 80, 99, 18, 10751, 14, 36, 27, 10402, 9648, 10749, 878, 53, 10752, 37, 10770];
const TV_GENRES = [10759, 16, 35, 80, 99, 18, 10751, 10762, 9648, 10765];

export const FILTERS: BrowseFilterOptions = {
  movie: { genres: MOVIE_GENRES.map((g) => ({ value: String(g), label: GENRE_LABELS[g].en })) },
  tv: { genres: TV_GENRES.map((g) => ({ value: String(g), label: GENRE_LABELS[g].en })) },
  sorts: [
    { value: 'popular', label: 'Popular' },
    { value: 'top_rated', label: 'Top rated' },
  ],
  years: [
    { value: '2020-present', label: '2020 – present' },
    { value: '2010-2019', label: '2010s' },
    { value: '2000-2009', label: '2000s' },
    { value: '1990-1999', label: '1990s' },
    { value: 'before-1990', label: 'Before 1990' },
  ],
  languages: ['en', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh', 'hi', 'ru'].map((l) => ({ value: l, label: l })),
  providers: [
    { value: 'netflix', label: 'Netflix' },
    { value: 'disney', label: 'Disney+' },
    { value: 'hbomax', label: 'Max' },
    { value: 'amazon', label: 'Prime Video' },
    { value: 'appletv', label: 'Apple TV+' },
    { value: 'hulu', label: 'Hulu' },
    { value: 'paramount', label: 'Paramount+' },
  ],
};
