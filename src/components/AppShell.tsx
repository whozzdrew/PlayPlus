import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, useNavigate } from 'react-router';
import { useAuth } from '@/state/AuthContext';
import {
  BookmarkIcon,
  FilmIcon,
  GlobeIcon,
  HomeIcon,
  SearchIcon,
  SettingsIcon,
  TvIcon,
  UserIcon,
} from './Icons';

export function AppShell({ children }: { children: ReactNode }) {
  const { copy, lang, setLang, activeProfile, user } = useAuth();
  const navigate = useNavigate();
  const [searchInput, setSearchInput] = useState('');

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const q = searchInput.trim();
    if (q.length >= 2) {
      navigate(`/search?q=${encodeURIComponent(q)}`);
    } else {
      navigate('/search');
    }
  };

  const initial = (activeProfile?.name || user?.email || 'P')[0]?.toUpperCase() ?? 'P';
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

  return (
    <div className={`pp-shell ${isTauri ? 'is-tauri' : ''}`}>
      {/* Desktop Left Rail */}
      <aside className="pp-rail" aria-label="Primary navigation">
        <div data-tauri-drag-region className="pp-drag-strip" />
        <Link to="/" className="pp-logo">
          <span>Play</span>
          <span className="pp-logo-plus">+</span>
        </Link>

        <nav className="pp-rail-nav">
          <NavLink to="/" end className={({ isActive }) => `pp-rail-link ${isActive ? 'is-active' : ''}`}>
            <HomeIcon />
            <span>{copy.nav.home}</span>
          </NavLink>
          <NavLink to="/movies" className={({ isActive }) => `pp-rail-link ${isActive ? 'is-active' : ''}`}>
            <FilmIcon />
            <span>{copy.nav.movies}</span>
          </NavLink>
          <NavLink to="/series" className={({ isActive }) => `pp-rail-link ${isActive ? 'is-active' : ''}`}>
            <TvIcon />
            <span>{copy.nav.series}</span>
          </NavLink>
          <NavLink to="/live" className={({ isActive }) => `pp-rail-link ${isActive ? 'is-active' : ''}`}>
            <GlobeIcon />
            <span>{lang === 'es' ? 'TV en Vivo' : 'Live TV'}</span>
          </NavLink>
          <NavLink to="/search" className={({ isActive }) => `pp-rail-link ${isActive ? 'is-active' : ''}`}>
            <SearchIcon />
            <span>{copy.nav.search}</span>
          </NavLink>
          <NavLink to="/library" className={({ isActive }) => `pp-rail-link ${isActive ? 'is-active' : ''}`}>
            <BookmarkIcon />
            <span>{copy.nav.library}</span>
          </NavLink>
          <NavLink to="/profile" className={({ isActive }) => `pp-rail-link ${isActive ? 'is-active' : ''}`}>
            <UserIcon />
            <span>{copy.nav.profile}</span>
          </NavLink>
        </nav>

        <div className="pp-rail-footer">
          <button
            type="button"
            className="pp-icon-btn"
            onClick={() => navigate('/profile')}
            title={copy.profile.title}
            aria-label={copy.profile.title}
          >
            <SettingsIcon />
          </button>
          <button
            type="button"
            className="pp-icon-btn"
            onClick={() => navigate('/tv')}
            title="TV Mode"
            aria-label="TV Mode"
          >
            <TvIcon />
          </button>
          <button
            type="button"
            className="pp-icon-btn"
            onClick={() => setLang(lang === 'es' ? 'en' : 'es')}
            title={lang === 'es' ? 'Switch to English' : 'Cambiar a Español'}
            aria-label="Language"
          >
            <GlobeIcon />
          </button>
          <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 'auto', paddingRight: 6 }}>
            {lang.toUpperCase()}
          </span>
        </div>
      </aside>

      {/* Top Floating Bar */}
      <header className="pp-topbar" data-tauri-drag-region>
        <Link to="/" className="pp-topbar-brand">
          <span>Play</span>
          <span className="pp-logo-plus">+</span>
        </Link>

        <form className="pp-search-pill" onSubmit={handleSearchSubmit} role="search">
          <button type="submit" aria-label={copy.nav.search} style={{ display: 'inline-flex', color: 'inherit' }}>
            <SearchIcon />
          </button>
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={copy.search.placeholder}
            aria-label={copy.search.placeholder}
          />
        </form>

        <Link to="/profile" className="pp-avatar-btn" aria-label={copy.nav.profile}>
          {initial}
        </Link>
      </header>

      {/* Main Content */}
      <main className="pp-main">{children}</main>

      {/* Mobile Bottom Tab Bar */}
      <nav className="pp-tabbar" aria-label="Mobile navigation">
        <NavLink to="/" end className={({ isActive }) => `pp-tab-link ${isActive ? 'is-active' : ''}`}>
          <HomeIcon />
          <span>{copy.nav.home}</span>
        </NavLink>
        <NavLink to="/movies" className={({ isActive }) => `pp-tab-link ${isActive ? 'is-active' : ''}`}>
          <FilmIcon />
          <span>{copy.nav.movies}</span>
        </NavLink>
        <NavLink to="/series" className={({ isActive }) => `pp-tab-link ${isActive ? 'is-active' : ''}`}>
          <TvIcon />
          <span>{copy.nav.series}</span>
        </NavLink>
        <NavLink to="/library" className={({ isActive }) => `pp-tab-link ${isActive ? 'is-active' : ''}`}>
          <BookmarkIcon />
          <span>{copy.nav.library}</span>
        </NavLink>
      </nav>
    </div>
  );
}
