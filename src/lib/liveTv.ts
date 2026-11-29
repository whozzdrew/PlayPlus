/**
 * Live TV client module (Desktop & Smart TV only).
 *
 * - Auto-detects the viewer's country from their IP address (via GeoJS / ipwho.is,
 *   with navigator.language fallback).
 * - Fetches public, CORS-enabled HLS (.m3u8) channel playlists from iptv-org
 *   for the selected country/region.
 */

export interface LiveChannel {
  id: string;
  name: string;
  logo: string | null;
  category: string;
  url: string;
}

export interface LiveCountry {
  code: string;
  name: string;
}

export const LIVE_COUNTRIES: LiveCountry[] = [
  { code: 'US', name: 'United States' },
  { code: 'ES', name: 'Spain' },
  { code: 'MX', name: 'Mexico' },
  { code: 'GB', name: 'United Kingdom' },
  { code: 'CA', name: 'Canada' },
  { code: 'AR', name: 'Argentina' },
  { code: 'CO', name: 'Colombia' },
  { code: 'CL', name: 'Chile' },
  { code: 'PE', name: 'Peru' },
  { code: 'BR', name: 'Brazil' },
  { code: 'FR', name: 'France' },
  { code: 'DE', name: 'Germany' },
  { code: 'IT', name: 'Italy' },
  { code: 'PT', name: 'Portugal' },
  { code: 'NL', name: 'Netherlands' },
  { code: 'SE', name: 'Sweden' },
  { code: 'PL', name: 'Poland' },
  { code: 'JP', name: 'Japan' },
  { code: 'KR', name: 'South Korea' },
  { code: 'AU', name: 'Australia' },
  { code: 'IN', name: 'India' },
  { code: 'TR', name: 'Turkey' },
  { code: 'AE', name: 'United Arab Emirates' },
  { code: 'INT', name: 'International' },
];

export async function detectIpCountry(): Promise<{ code: string; name: string }> {
  try {
    const res = await fetch('https://get.geojs.io/v1/ip/country.json', { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const data = (await res.json()) as { country?: string; name?: string };
      if (data.country && /^[A-Z]{2}$/.test(data.country)) {
        return { code: data.country, name: data.name || data.country };
      }
    }
  } catch {
    // try fallback
  }

  try {
    const res = await fetch('https://ipwho.is/', { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const data = (await res.json()) as { country_code?: string; country?: string };
      if (data.country_code && /^[A-Z]{2}$/.test(data.country_code)) {
        return { code: data.country_code, name: data.country || data.country_code };
      }
    }
  } catch {
    // fallback to browser locale
  }

  const localeParts = (navigator.language || 'en-US').split('-');
  const code = (localeParts[1] || 'US').toUpperCase();
  const found = LIVE_COUNTRIES.find((c) => c.code === code);
  return { code: found ? found.code : 'US', name: found?.name ?? 'United States' };
}

export function parseM3uPlaylist(m3u: string): { channels: LiveChannel[]; categories: string[] } {
  const lines = m3u.split(/\r?\n/);
  const channels: LiveChannel[] = [];
  const categoriesSet = new Set<string>();
  const seenUrls = new Set<string>();

  let currentMeta: { name: string; logo: string | null; category: string; id: string } | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF:')) {
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      const idMatch = line.match(/tvg-id="([^"]*)"/i);
      const commaIdx = line.lastIndexOf(',');
      const rawName = commaIdx !== -1 ? line.slice(commaIdx + 1).trim() : 'Live Channel';
      const name = rawName.replace(/\s*\[[^\]]*\]\s*/g, ' ').trim();
      const rawGroup = (groupMatch?.[1] || 'General').split(';')[0].trim() || 'General';
      const category = rawGroup === 'Undefined' ? 'General' : rawGroup;

      currentMeta = {
        id: idMatch?.[1] || name,
        name,
        logo: logoMatch?.[1] || null,
        category,
      };
      continue;
    }

    if (!line.startsWith('#') && currentMeta) {
      // Prefer HTTPS HLS streams so WebViews/browsers don't block mixed content
      if (line.startsWith('https://') && !seenUrls.has(line)) {
        seenUrls.add(line);
        categoriesSet.add(currentMeta.category);
        channels.push({
          id: `${currentMeta.id}-${channels.length}`,
          name: currentMeta.name,
          logo: currentMeta.logo,
          category: currentMeta.category,
          url: line,
        });
      }
      currentMeta = null;
    }
  }

  return {
    channels,
    categories: ['All', ...[...categoriesSet].sort()],
  };
}

export async function fetchLiveChannels(countryCode: string): Promise<{ channels: LiveChannel[]; categories: string[] }> {
  const code = countryCode.toLowerCase();
  const url =
    code === 'int'
      ? 'https://iptv-org.github.io/iptv/languages/eng.m3u'
      : `https://iptv-org.github.io/iptv/countries/${encodeURIComponent(code)}.m3u`;

  const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`Live TV unavailable for ${countryCode}`);
  const text = await res.text();
  return parseM3uPlaylist(text);
}
