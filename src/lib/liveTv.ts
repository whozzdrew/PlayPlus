/**
 * Live TV service (Desktop & Smart TV only).
 *
 * - Auto-detects viewer country via IP geolocation.
 * - Combines the country's public M3U8 playlist with dedicated Sports, Movies,
 *   and News streams, filtering out [Geo-blocked] and [Not 24/7] entries.
 * - Assigns Megacable-style channel numbers grouped by category:
 *     100s General / Entretenimiento
 *     200s Cine / Movies
 *     300s Noticias / News
 *     500s Deportes / Sports
 *     600s Infantil / Kids
 *     700s Música / Music
 */

export interface LiveChannel {
  id: string;
  number: number;
  name: string;
  logo: string | null;
  category: 'Sports' | 'Movies' | 'News' | 'Entertainment' | 'Kids' | 'Music' | 'General';
  url: string;
}

export interface LiveCountry {
  code: string;
  name: string;
}

export const LIVE_COUNTRIES: LiveCountry[] = [
  { code: 'MX', name: 'México' },
  { code: 'US', name: 'United States' },
  { code: 'ES', name: 'España' },
  { code: 'AR', name: 'Argentina' },
  { code: 'CO', name: 'Colombia' },
  { code: 'CL', name: 'Chile' },
  { code: 'PE', name: 'Perú' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'CA', name: 'Canada' },
  { code: 'BR', name: 'Brasil' },
  { code: 'FR', name: 'France' },
  { code: 'DE', name: 'Germany' },
  { code: 'IT', name: 'Italy' },
  { code: 'INT', name: 'International' },
];

export const LIVE_CATEGORIES = [
  { id: 'All', es: 'Todos', en: 'All' },
  { id: 'Sports', es: 'Deportes', en: 'Sports' },
  { id: 'Movies', es: 'Cine y Series', en: 'Movies' },
  { id: 'Entertainment', es: 'Entretenimiento', en: 'Entertainment' },
  { id: 'News', es: 'Noticias', en: 'News' },
  { id: 'Kids', es: 'Infantil', en: 'Kids' },
  { id: 'Music', es: 'Música', en: 'Music' },
] as const;

export async function detectIpCountry(): Promise<{ code: string; name: string }> {
  try {
    const res = await fetch('https://get.geojs.io/v1/ip/country.json', { signal: AbortSignal.timeout(3500) });
    if (res.ok) {
      const data = (await res.json()) as { country?: string; name?: string };
      if (data.country && /^[A-Z]{2}$/.test(data.country)) {
        return { code: data.country, name: data.name || data.country };
      }
    }
  } catch {
    // fallback
  }

  try {
    const res = await fetch('https://ipwho.is/', { signal: AbortSignal.timeout(3500) });
    if (res.ok) {
      const data = (await res.json()) as { country_code?: string; country?: string };
      if (data.country_code && /^[A-Z]{2}$/.test(data.country_code)) {
        return { code: data.country_code, name: data.country || data.country_code };
      }
    }
  } catch {
    // fallback
  }

  const localeParts = (navigator.language || 'es-MX').split('-');
  const code = (localeParts[1] || 'US').toUpperCase();
  const found = LIVE_COUNTRIES.find((c) => c.code === code);
  return { code: found ? found.code : 'US', name: found?.name ?? 'United States' };
}

function normalizeCategory(raw: string): LiveChannel['category'] {
  const s = raw.toLowerCase();
  if (s.includes('sport') || s.includes('deport') || s.includes('football') || s.includes('soccer') || s.includes('racing')) {
    return 'Sports';
  }
  if (s.includes('movie') || s.includes('cine') || s.includes('series') || s.includes('classic')) {
    return 'Movies';
  }
  if (s.includes('news') || s.includes('notic')) {
    return 'News';
  }
  if (s.includes('kid') || s.includes('animation') || s.includes('child') || s.includes('infantil')) {
    return 'Kids';
  }
  if (s.includes('music') || s.includes('músic')) {
    return 'Music';
  }
  if (s.includes('entertain') || s.includes('comedy') || s.includes('lifestyle') || s.includes('general')) {
    return 'Entertainment';
  }
  return 'General';
}

function parseRawM3u(m3u: string, forcedCategory?: LiveChannel['category']): Omit<LiveChannel, 'number'>[] {
  const lines = m3u.split(/\r?\n/);
  const out: Omit<LiveChannel, 'number'>[] = [];
  let meta: { id: string; name: string; logo: string | null; category: LiveChannel['category'] } | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF:')) {
      // Skip known geo-blocked or offline/non-24/7 entries
      if (/\[geo-blocked\]|\[not 24\/7\]/i.test(line)) {
        meta = null;
        continue;
      }
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      const idMatch = line.match(/tvg-id="([^"]*)"/i);
      const commaIdx = line.lastIndexOf(',');
      const rawName = commaIdx !== -1 ? line.slice(commaIdx + 1).trim() : 'Live Channel';
      const name = rawName.replace(/\s*\[[^\]]*\]\s*/g, ' ').replace(/\s*\(\d+p\)\s*/gi, '').trim();
      const category = forcedCategory ?? normalizeCategory(groupMatch?.[1] || '');

      meta = {
        id: idMatch?.[1] || name,
        name,
        logo: logoMatch?.[1] || null,
        category,
      };
      continue;
    }

    if (!line.startsWith('#') && meta) {
      if (line.startsWith('https://')) {
        out.push({
          id: `${meta.id}-${out.length}`,
          name: meta.name,
          logo: meta.logo,
          category: meta.category,
          url: line,
        });
      }
      meta = null;
    }
  }

  return out;
}

const CATEGORY_BASE_NUM: Record<LiveChannel['category'], number> = {
  Entertainment: 101,
  General: 151,
  Movies: 201,
  News: 301,
  Sports: 501,
  Kids: 601,
  Music: 701,
};

export async function fetchLiveChannels(countryCode: string): Promise<{ channels: LiveChannel[] }> {
  const code = countryCode.toLowerCase();
  const countryUrl =
    code === 'int'
      ? 'https://iptv-org.github.io/iptv/languages/eng.m3u'
      : `https://iptv-org.github.io/iptv/countries/${encodeURIComponent(code)}.m3u`;

  // Fetch country playlist + dedicated Sports & Movies playlists in parallel
  const [countryRes, sportsRes, moviesRes] = await Promise.allSettled([
    fetch(countryUrl, { signal: AbortSignal.timeout(10000) }).then((r) => (r.ok ? r.text() : '')),
    fetch('https://iptv-org.github.io/iptv/categories/sports.m3u', { signal: AbortSignal.timeout(10000) }).then((r) =>
      r.ok ? r.text() : '',
    ),
    fetch('https://iptv-org.github.io/iptv/categories/movies.m3u', { signal: AbortSignal.timeout(10000) }).then((r) =>
      r.ok ? r.text() : '',
    ),
  ]);

  const rawCountry = countryRes.status === 'fulfilled' ? parseRawM3u(countryRes.value) : [];
  const rawSports = sportsRes.status === 'fulfilled' ? parseRawM3u(sportsRes.value, 'Sports') : [];
  const rawMovies = moviesRes.status === 'fulfilled' ? parseRawM3u(moviesRes.value, 'Movies') : [];

  // Deduplicate by URL and channel name, prioritizing country channels first, then Sports & Movies
  const seenUrls = new Set<string>();
  const seenNames = new Set<string>();
  const merged: Omit<LiveChannel, 'number'>[] = [];

  for (const ch of [...rawCountry, ...rawSports.slice(0, 80), ...rawMovies.slice(0, 60)]) {
    const normName = ch.name.toLowerCase();
    if (seenUrls.has(ch.url) || seenNames.has(normName)) continue;
    seenUrls.add(ch.url);
    seenNames.add(normName);
    merged.push(ch);
  }

  // Assign Megacable-style channel numbers grouped by category
  const counters: Record<LiveChannel['category'], number> = { ...CATEGORY_BASE_NUM };
  const numbered: LiveChannel[] = merged.map((ch) => {
    const num = counters[ch.category]++;
    return { ...ch, number: num };
  });

  numbered.sort((a, b) => a.number - b.number);
  return { channels: numbered };
}
