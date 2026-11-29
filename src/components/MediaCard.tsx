import type { MediaSummary } from '@shared/types';
import { motion } from 'motion/react';
import { Link } from 'react-router';
import { backdropUrl, posterUrl } from '@/lib/media';
import { StarIcon } from './Icons';

interface MediaCardProps {
  media: MediaSummary;
  wide?: boolean;
  subtitle?: string;
  progressPct?: number;
}

export function MediaCard({ media, wide = false, subtitle, progressPct }: MediaCardProps) {
  const imgSrc = wide
    ? backdropUrl(media.backdropPath, 'w780') ?? posterUrl(media.posterPath, 'w500')
    : posterUrl(media.posterPath, 'w500');

  return (
    <motion.div
      className={`pp-card ${wide ? 'pp-card-wide' : ''}`}
      whileTap={{ scale: 0.96 }}
      transition={{ duration: 0.16 }}
    >
      <Link to={`/title/${media.type}/${media.id}`} style={{ display: 'flex', flexDirection: 'column', gap: 7, minWidth: 0 }}>
        <div className="pp-card-poster">
          {imgSrc ? (
            <img src={imgSrc} alt={media.title} loading="lazy" decoding="async" />
          ) : (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 12,
                textAlign: 'center',
                fontSize: 12,
                color: 'var(--text-muted)',
              }}
            >
              {media.title}
            </div>
          )}
          <div className="pp-card-overlay">
            {media.rating ? (
              <span className="pp-card-rating">
                <StarIcon style={{ color: 'var(--accent-rating)' }} />
                {media.rating.toFixed(1)}
              </span>
            ) : (
              <span />
            )}
            {media.year && <span className="pp-card-sub">{media.year}</span>}
          </div>
          {typeof progressPct === 'number' && progressPct > 0 && (
            <div className="pp-progress-track">
              <div className="pp-progress-fill" style={{ width: `${Math.min(100, Math.max(2, progressPct))}%` }} />
            </div>
          )}
        </div>
        <div className="pp-card-title" title={media.title}>
          {media.title}
        </div>
        {subtitle && <div className="pp-card-sub">{subtitle}</div>}
      </Link>
    </motion.div>
  );
}
