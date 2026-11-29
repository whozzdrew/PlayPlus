import type { MediaSummary } from '@shared/types';
import { Link } from 'react-router';
import { useAuth } from '@/state/AuthContext';
import { ChevronRightIcon } from './Icons';
import { MediaCard } from './MediaCard';

interface MediaRowProps {
  title: string;
  items: MediaSummary[];
  seeAllTo?: string;
  wide?: boolean;
}

export function MediaRow({ title, items, seeAllTo, wide = false }: MediaRowProps) {
  const { copy } = useAuth();
  if (!items.length) return null;

  return (
    <section className="pp-section">
      <div className="pp-section-head">
        <h2 className="pp-section-title">{title}</h2>
        {seeAllTo && (
          <Link to={seeAllTo} className="pp-section-link">
            <span>{copy.actions.seeAll}</span>
            <ChevronRightIcon />
          </Link>
        )}
      </div>
      <div className="pp-rail-scroll">
        {items.map((item) => (
          <MediaCard key={`${item.type}-${item.id}`} media={item} wide={wide} />
        ))}
      </div>
    </section>
  );
}
