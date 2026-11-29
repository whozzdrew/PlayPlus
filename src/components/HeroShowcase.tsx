import type { MediaSummary } from '@shared/types';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { backdropUrl } from '@/lib/media';
import { useAuth } from '@/state/AuthContext';
import { useLibrary } from '@/state/useLibrary';
import { CheckIcon, PlayIcon, PlusIcon, StarIcon } from './Icons';

interface HeroShowcaseProps {
  items: MediaSummary[];
}

export function HeroShowcase({ items }: HeroShowcaseProps) {
  const [index, setIndex] = useState(0);
  const navigate = useNavigate();
  const { copy } = useAuth();
  const { isInList, toggleList } = useLibrary();

  const slides = items.slice(0, 6);

  useEffect(() => {
    if (slides.length <= 1) return;
    const timer = window.setInterval(() => {
      setIndex((i) => (i + 1) % slides.length);
    }, 8000);
    return () => window.clearInterval(timer);
  }, [slides.length]);

  const current = slides[index] ?? slides[0];
  if (!current) return null;

  const bg = backdropUrl(current.backdropPath, 'original');
  const inWatchlist = isInList(current.type, current.id, 'watchlist');

  return (
    <section className="pp-hero" aria-label="Featured">
      {bg && <div className="pp-hero-backdrop" style={{ backgroundImage: `url("${bg}")` }} />}
      <div className="pp-hero-scrim" />

      <div className="pp-hero-content">
        <div className="pp-hero-copy">
          <div className="pp-hero-eyebrow">
            <span>{current.type === 'tv' ? copy.media.tv : copy.media.movie}</span>
          </div>
          <h1 className="pp-hero-title">{current.title}</h1>
          {current.overview && <p className="pp-hero-overview">{current.overview}</p>}
          <div className="pp-hero-meta">
            {current.rating && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
                <StarIcon style={{ color: 'var(--accent-rating)' }} />
                {current.rating.toFixed(1)}/10
              </span>
            )}
            {current.rating && current.year && <span className="pp-meta-sep">•</span>}
            {current.year && <span>{current.year}</span>}
            <span className="pp-badge">HD</span>
          </div>
          <div className="pp-hero-actions">
            <button
              type="button"
              className="pp-btn-primary"
              onClick={() => navigate(`/title/${current.type}/${current.id}?play=1`)}
            >
              <PlayIcon />
              <span>{copy.actions.play}</span>
            </button>
            <button
              type="button"
              className={`pp-btn-secondary ${inWatchlist ? 'is-active' : ''}`}
              onClick={() => toggleList.mutate({ media: current, list: 'watchlist' })}
            >
              {inWatchlist ? <CheckIcon /> : <PlusIcon />}
              <span>{inWatchlist ? copy.actions.inList : copy.actions.addToList}</span>
            </button>
          </div>
        </div>

        {slides.length > 1 && (
          <div className="pp-hero-dots" role="tablist" aria-label="Featured titles">
            {slides.map((s, i) => (
              <button
                key={`${s.type}-${s.id}`}
                type="button"
                role="tab"
                aria-selected={i === index}
                aria-label={s.title}
                className={`pp-hero-dot ${i === index ? 'is-active' : ''}`}
                onClick={() => setIndex(i)}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
