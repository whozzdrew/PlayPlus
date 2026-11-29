import type { Session, User } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { COPY, type Lang } from '@/lib/i18n';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';

export interface ViewerProfile {
  id: string;
  user_id: string;
  name: string;
  avatar_tone: string;
  language: Lang;
  region: string;
  autoplay_next: boolean;
  is_kids: boolean;
}

interface AuthContextValue {
  configured: boolean;
  loading: boolean;
  session: Session | null;
  user: User | null;
  profiles: ViewerProfile[];
  activeProfile: ViewerProfile | null;
  lang: Lang;
  region: string;
  autoplayNext: boolean;
  copy: (typeof COPY)[Lang];
  setLang: (lang: Lang) => Promise<void>;
  setRegion: (region: string) => Promise<void>;
  setAutoplayNext: (v: boolean) => Promise<void>;
  selectProfile: (id: string) => void;
  createProfile: (name: string, isKids?: boolean) => Promise<void>;
  deleteProfile: (id: string) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, displayName: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfiles: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const LS_PROFILE_ID = 'playplus:active_profile_id';
const LS_LANG = 'playplus:lang';
const LS_REGION = 'playplus:region';
const LS_AUTOPLAY = 'playplus:autoplay';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [session, setSession] = useState<Session | null>(null);
  const [profiles, setProfiles] = useState<ViewerProfile[]>([]);
  const [activeId, setActiveId] = useState<string | null>(() => localStorage.getItem(LS_PROFILE_ID));
  const [guestLang, setGuestLang] = useState<Lang>(() => (localStorage.getItem(LS_LANG) === 'en' ? 'en' : 'es'));
  const [guestRegion, setGuestRegion] = useState<string>(() => localStorage.getItem(LS_REGION) || 'US');
  const [guestAutoplay, setGuestAutoplay] = useState<boolean>(() => localStorage.getItem(LS_AUTOPLAY) !== 'false');

  const fetchProfiles = useCallback(async (userId: string) => {
    if (!supabase) return;
    const { data, error } = await supabase
      .from('profiles')
      .select('id, user_id, name, avatar_tone, language, region, autoplay_next, is_kids')
      .eq('user_id', userId)
      .order('created_at', { ascending: true });
    if (!error && data) {
      const list = data as ViewerProfile[];
      setProfiles(list);
      setActiveId((prev) => {
        if (prev && list.some((p) => p.id === prev)) return prev;
        const first = list[0]?.id ?? null;
        if (first) localStorage.setItem(LS_PROFILE_ID, first);
        return first;
      });
    }
  }, []);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setSession(data.session);
      if (data.session?.user) {
        fetchProfiles(data.session.user.id).finally(() => mounted && setLoading(false));
      } else {
        setLoading(false);
      }
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (nextSession?.user) {
        fetchProfiles(nextSession.user.id);
      } else {
        setProfiles([]);
        setActiveId(null);
      }
    });
    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, [fetchProfiles]);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeId) ?? profiles[0] ?? null,
    [profiles, activeId],
  );

  const lang: Lang = activeProfile?.language ?? guestLang;
  const region: string = activeProfile?.region ?? guestRegion;
  const autoplayNext: boolean = activeProfile?.autoplay_next ?? guestAutoplay;

  const updateActiveProfile = useCallback(
    async (patch: Partial<Pick<ViewerProfile, 'language' | 'region' | 'autoplay_next'>>) => {
      if (!supabase || !activeProfile) return;
      const { error } = await supabase.from('profiles').update(patch).eq('id', activeProfile.id);
      if (!error) {
        setProfiles((prev) => prev.map((p) => (p.id === activeProfile.id ? { ...p, ...patch } : p)));
      }
    },
    [activeProfile],
  );

  const setLang = useCallback(
    async (next: Lang) => {
      localStorage.setItem(LS_LANG, next);
      setGuestLang(next);
      await updateActiveProfile({ language: next });
    },
    [updateActiveProfile],
  );

  const setRegion = useCallback(
    async (next: string) => {
      const code = next.toUpperCase();
      localStorage.setItem(LS_REGION, code);
      setGuestRegion(code);
      await updateActiveProfile({ region: code });
    },
    [updateActiveProfile],
  );

  const setAutoplayNext = useCallback(
    async (next: boolean) => {
      localStorage.setItem(LS_AUTOPLAY, String(next));
      setGuestAutoplay(next);
      await updateActiveProfile({ autoplay_next: next });
    },
    [updateActiveProfile],
  );

  const selectProfile = useCallback((id: string) => {
    localStorage.setItem(LS_PROFILE_ID, id);
    setActiveId(id);
  }, []);

  const createProfile = useCallback(
    async (name: string, isKids = false) => {
      if (!supabase || !session?.user) throw new Error('Authentication required');
      const tones = ['silver', 'graphite', 'ivory', 'slate', 'sand', 'steel'];
      const tone = tones[profiles.length % tones.length];
      const { error } = await supabase.from('profiles').insert({
        user_id: session.user.id,
        name: name.trim(),
        avatar_tone: tone,
        language: lang,
        region,
        is_kids: isKids,
      });
      if (error) throw error;
      await fetchProfiles(session.user.id);
    },
    [fetchProfiles, lang, profiles.length, region, session?.user],
  );

  const deleteProfile = useCallback(
    async (id: string) => {
      if (!supabase || !session?.user || profiles.length <= 1) return;
      const { error } = await supabase.from('profiles').delete().eq('id', id);
      if (error) throw error;
      await fetchProfiles(session.user.id);
    },
    [fetchProfiles, profiles.length, session?.user],
  );

  const signIn = useCallback(async (email: string, password: string) => {
    if (!supabase) throw new Error('Supabase is not configured');
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }, []);

  const signUp = useCallback(async (email: string, password: string, displayName: string) => {
    if (!supabase) throw new Error('Supabase is not configured');
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { display_name: displayName } },
    });
    if (error) throw error;
  }, []);

  const signOut = useCallback(async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
  }, []);

  const refreshProfiles = useCallback(async () => {
    if (session?.user) await fetchProfiles(session.user.id);
  }, [fetchProfiles, session?.user]);

  const value = useMemo<AuthContextValue>(
    () => ({
      configured: isSupabaseConfigured,
      loading,
      session,
      user: session?.user ?? null,
      profiles,
      activeProfile,
      lang,
      region,
      autoplayNext,
      copy: COPY[lang],
      setLang,
      setRegion,
      setAutoplayNext,
      selectProfile,
      createProfile,
      deleteProfile,
      signIn,
      signUp,
      signOut,
      refreshProfiles,
    }),
    [
      activeProfile,
      autoplayNext,
      createProfile,
      deleteProfile,
      lang,
      loading,
      profiles,
      refreshProfiles,
      region,
      selectProfile,
      session,
      setAutoplayNext,
      setLang,
      setRegion,
      signIn,
      signOut,
      signUp,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
