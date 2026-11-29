import { describe, expect, it } from 'vitest';
import { buildListingPath, decodeEntities, extractCards, parseHome, parseListing } from '../supabase/functions/_shared/filmpire';
import { normalizeDetail, normalizeSummary } from '../supabase/functions/_shared/normalize';

describe('Filmpire adapter', () => {
  it('decodes HTML entities cleanly', () => {
    expect(decodeEntities('Dune &amp; &quot;Messiah&quot; &#x27;26')).toBe('Dune & "Messiah" \'26');
  });

  it('extracts unique cards keeping richest copy', () => {
    const html = `
      <div data-media='{"id":27205,"title":"Inception","poster_path":"/a.jpg","media_type":"movie"}'></div>
      <div data-media='{"id":27205,"title":"Inception","overview":"Dream heist","poster_path":"/a.jpg","backdrop_path":"/b.jpg","vote_average":8.4,"media_type":"movie"}'></div>
      <div data-media='{"id":1399,"name":"Game of Thrones","poster_path":"/c.jpg","media_type":"tv","first_air_date":"2011-04-17"}'></div>
    `;
    const cards = extractCards(html);
    expect(cards).toHaveLength(2);
    expect(cards[0].title).toBe('Inception');
    expect(cards[0].overview).toBe('Dream heist');
    expect(cards[0].rating).toBe(8.4);
    expect(cards[1].type).toBe('tv');
    expect(cards[1].year).toBe(2011);
  });

  it('parses home lanes and skips recently viewed', () => {
    const html = `
      <section class="h-[80lvh] isolate"><div data-media='{"id":1,"title":"Hero","backdrop_path":"/h.jpg","overview":"x","media_type":"movie"}'></div></section>
      <section data-lane data-recent="true"><h2>Recently Viewed</h2><div data-media='{"id":2,"title":"Local"}'></div></section>
      <section data-lane><h2>Trending movies this week</h2><div data-media='{"id":3,"title":"Dune","media_type":"movie"}'></div></section>
      <section data-lane><h2>Popular series</h2><div data-media='{"id":4,"name":"Severance","media_type":"tv"}'></div></section>
    `;
    const parsed = parseHome(html);
    expect(parsed.hero).toHaveLength(1);
    expect(parsed.rows.map((r) => r.key)).toEqual(['trending_movies', 'popular_tv']);
  });

  it('detects pagination in listing HTML', () => {
    const html = `
      <div data-media='{"id":10,"title":"Tenet","media_type":"movie"}'></div>
      <a href="/movies?g=popular&amp;p=2">Next</a>
    `;
    const page1 = parseListing(html, 'movie', 1);
    expect(page1.hasMore).toBe(true);
    expect(page1.results).toHaveLength(1);

    const page2 = parseListing(html, 'movie', 2);
    expect(page2.hasMore).toBe(false);
  });

  it('builds validated listing paths', () => {
    expect(buildListingPath({ type: 'movie', sort: 'top_rated', genre: '28', years: '2020-present', page: 2 })).toBe(
      '/movies?g=28&y=2020-present&p=2',
    );
    expect(() => buildListingPath({ type: 'tv', years: 'invalid' })).toThrow();
  });

  it('filters adult/softcore titles and normalizes detail', () => {
    expect(normalizeSummary({ id: 99, title: 'Adult', adult: true })).toBeNull();
    const d = normalizeDetail('movie', {
      id: 27205,
      title: 'Inception',
      runtime: 148,
      release_date: '2010-07-15',
      genres: [{ id: 28, name: 'Action' }],
      videos: { results: [{ site: 'YouTube', key: 'YoHD9XEInc0', name: 'Trailer', type: 'Trailer', official: true }] },
    });
    expect(d.runtime).toBe(148);
    expect(d.year).toBe(2010);
    expect(d.videos[0].key).toBe('YoHD9XEInc0');
  });
});
