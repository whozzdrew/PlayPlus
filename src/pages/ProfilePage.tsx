import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { TrashIcon } from '@/components/Icons';
import { api } from '@/lib/api';
import { useAuth } from '@/state/AuthContext';

const REGIONS = ['US', 'ES', 'MX', 'AR', 'CO', 'CL', 'GB', 'CA', 'FR', 'DE', 'IT', 'JP'];

export function ProfilePage() {
  const {
    configured,
    user,
    profiles,
    activeProfile,
    lang,
    region,
    autoplayNext,
    copy,
    setLang,
    setRegion,
    setAutoplayNext,
    selectProfile,
    createProfile,
    deleteProfile,
    signIn,
    signUp,
    signOut,
  } = useAuth();

  const configQuery = useQuery({ queryKey: ['config'], queryFn: api.config, staleTime: 5 * 60 * 1000 });

  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [newProfileName, setNewProfileName] = useState('');

  const handleAuth = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      if (authMode === 'signin') await signIn(email, password);
      else await signUp(email, password, displayName || email.split('@')[0]);
    } catch (err) {
      setAuthError((err as Error)?.message ?? 'Error');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCreateProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!newProfileName.trim()) return;
    await createProfile(newProfileName.trim());
    setNewProfileName('');
  };

  return (
    <div className="pp-page-pad" style={{ maxWidth: 860 }}>
      <div className="pp-page-header">
        <h1 className="pp-page-title">{copy.profile.title}</h1>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
        {/* Account & Auth */}
        <section className="pp-panel">
          <h2 style={{ margin: '0 0 14px', fontSize: 17, fontWeight: 700 }}>{copy.profile.account}</h2>

          {!configured ? (
            <p style={{ margin: 0, fontSize: 13.5, color: 'var(--text-secondary)' }}>
              Supabase no está configurado en este entorno (<code>VITE_SUPABASE_URL</code> / <code>VITE_SUPABASE_ANON_KEY</code>).
              Tus listas y preferencias se guardan localmente en este dispositivo.
            </p>
          ) : user ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <div style={{ fontWeight: 600 }}>{user.email}</div>
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>ID: {user.id.slice(0, 8)}…</div>
              </div>
              <button type="button" className="pp-btn-secondary pp-btn-sm" onClick={signOut}>
                {copy.actions.signOut}
              </button>
            </div>
          ) : (
            <form onSubmit={handleAuth} style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 400 }}>
              <div className="pp-segmented" style={{ alignSelf: 'flex-start' }}>
                <button
                  type="button"
                  className={`pp-seg-btn ${authMode === 'signin' ? 'is-active' : ''}`}
                  onClick={() => setAuthMode('signin')}
                >
                  {copy.actions.signIn}
                </button>
                <button
                  type="button"
                  className={`pp-seg-btn ${authMode === 'signup' ? 'is-active' : ''}`}
                  onClick={() => setAuthMode('signup')}
                >
                  {copy.actions.signUp}
                </button>
              </div>
              {authMode === 'signup' && (
                <input
                  type="text"
                  className="pp-input"
                  placeholder="Nombre"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              )}
              <input
                type="email"
                required
                className="pp-input"
                placeholder="Email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <input
                type="password"
                required
                minLength={6}
                className="pp-input"
                placeholder="Contraseña"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              {authError && <div style={{ fontSize: 13, color: 'var(--accent-danger)' }}>{authError}</div>}
              <button type="submit" className="pp-btn-primary" disabled={authBusy}>
                {authMode === 'signin' ? copy.actions.signIn : copy.actions.signUp}
              </button>
            </form>
          )}
        </section>

        {/* Viewer Profiles */}
        {user && (
          <section className="pp-panel">
            <h2 style={{ margin: '0 0 14px', fontSize: 17, fontWeight: 700 }}>{copy.profile.profiles}</h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
              {profiles.map((p) => {
                const active = p.id === activeProfile?.id;
                return (
                  <div
                    key={p.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '8px 14px',
                      borderRadius: 999,
                      background: active ? 'rgba(255,255,255,0.16)' : 'var(--bg-elevated)',
                      border: `1px solid ${active ? 'var(--border-focus)' : 'var(--border-subtle)'}`,
                    }}
                  >
                    <button type="button" onClick={() => selectProfile(p.id)} style={{ fontWeight: active ? 700 : 500, fontSize: 13.5 }}>
                      {p.name}
                    </button>
                    {profiles.length > 1 && (
                      <button type="button" onClick={() => deleteProfile(p.id)} aria-label={copy.actions.delete}>
                        <TrashIcon />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {profiles.length < 6 && (
              <form onSubmit={handleCreateProfile} style={{ display: 'flex', gap: 10, maxWidth: 360 }}>
                <input
                  type="text"
                  className="pp-input"
                  placeholder={copy.profile.addProfile}
                  value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                />
                <button type="submit" className="pp-btn-secondary" disabled={!newProfileName.trim()}>
                  +
                </button>
              </form>
            )}
          </section>
        )}

        {/* Preferences */}
        <section className="pp-panel" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
            <span style={{ fontSize: 14, fontWeight: 500 }}>{copy.profile.language}</span>
            <div className="pp-segmented">
              <button type="button" className={`pp-seg-btn ${lang === 'es' ? 'is-active' : ''}`} onClick={() => setLang('es')}>
                Español
              </button>
              <button type="button" className={`pp-seg-btn ${lang === 'en' ? 'is-active' : ''}`} onClick={() => setLang('en')}>
                English
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
            <span style={{ fontSize: 14, fontWeight: 500 }}>{copy.profile.region}</span>
            <select className="pp-select" value={region} onChange={(e) => setRegion(e.target.value)}>
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, cursor: 'pointer' }}>
            <span style={{ fontSize: 14, fontWeight: 500 }}>{copy.profile.autoplay}</span>
            <input
              type="checkbox"
              checked={autoplayNext}
              onChange={(e) => setAutoplayNext(e.target.checked)}
              style={{ width: 18, height: 18, accentColor: '#ffffff' }}
            />
          </label>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
            <span style={{ fontSize: 14, fontWeight: 500 }}>Smart TV / Fire Stick Mode</span>
            <a href="/tv" className="pp-btn-secondary pp-btn-sm">
              Open TV Mode
            </a>
          </div>
        </section>

        {/* Backend Status */}
        <section className="pp-panel">
          <h2 style={{ margin: '0 0 12px', fontSize: 17, fontWeight: 700 }}>{copy.profile.backendStatus}</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, fontSize: 13 }}>
            <div>
              <div style={{ color: 'var(--text-muted)' }}>Catalog Source</div>
              <div style={{ fontWeight: 600 }}>Filmpire ({configQuery.data?.capabilities.catalogDb ? 'Postgres Sync' : 'Live'})</div>
            </div>
            <div>
              <div style={{ color: 'var(--text-muted)' }}>TMDB Enrichment</div>
              <div style={{ fontWeight: 600 }}>{configQuery.data?.capabilities.tmdb ? 'Enabled' : 'Not configured'}</div>
            </div>
            <div>
              <div style={{ color: 'var(--text-muted)' }}>Supabase Auth & RLS</div>
              <div style={{ fontWeight: 600 }}>{configured ? 'Connected' : 'Local mode'}</div>
            </div>
            <div>
              <div style={{ color: 'var(--text-muted)' }}>Playback Providers</div>
              <div style={{ fontWeight: 600 }}>
                {configQuery.data?.capabilities.playback.length ? configQuery.data.capabilities.playback.join(', ') : 'Trailers only'}
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
