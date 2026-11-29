import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router';
import { AppShell } from '@/components/AppShell';
import { CatalogPage } from '@/pages/CatalogPage';
import { HomePage } from '@/pages/HomePage';
import { LibraryPage } from '@/pages/LibraryPage';
import { LiveTvPage } from '@/pages/LiveTvPage';
import { ProfilePage } from '@/pages/ProfilePage';
import { SearchPage } from '@/pages/SearchPage';
import { TitleDetailPage } from '@/pages/TitleDetailPage';
import { AuthProvider } from '@/state/AuthContext';
import { TvApp } from '@/tv/TvApp';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: true,
    },
  },
});

const TV_ONLY = import.meta.env.VITE_TV_ONLY === 'true';

function isTvDevice(): boolean {
  if (TV_ONLY) return true;
  if (typeof window === 'undefined') return false;
  if (new URLSearchParams(window.location.search).get('tv') === '1') return true;
  const ua = navigator.userAgent || '';
  return /\b(AFT|Android TV|GoogleTV|BRAVIA|Tizen|Web0S|SMART-TV|SmartTV|Roku|CrKey|FireTV)\b/i.test(ua);
}

export function App() {
  const tvAuto = isTvDevice();

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const listener = CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        queryClient.invalidateQueries({ queryKey: ['home'] });
        queryClient.invalidateQueries({ queryKey: ['browse'] });
        queryClient.invalidateQueries({ queryKey: ['tv-browse'] });
      }
    });
    const backListener = CapApp.addListener('backButton', ({ canGoBack }) => {
      if (tvAuto) return;
      if (canGoBack) {
        window.history.back();
      } else {
        CapApp.minimizeApp().catch(() => undefined);
      }
    });
    return () => {
      listener.then((h) => h.remove()).catch(() => undefined);
      backListener.then((h) => h.remove()).catch(() => undefined);
    };
  }, [tvAuto]);

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/tv/*" element={<TvApp />} />
            <Route path="/live" element={tvAuto ? <TvApp /> : <LiveTvPage />} />
            <Route
              path="*"
              element={
                tvAuto ? (
                  <TvApp />
                ) : (
                  <AppShell>
                    <Routes>
                      <Route path="/" element={<HomePage />} />
                      <Route path="/movies" element={<CatalogPage type="movie" />} />
                      <Route path="/series" element={<CatalogPage type="tv" />} />
                      <Route path="/search" element={<SearchPage />} />
                      <Route path="/title/:type/:id" element={<TitleDetailPage />} />
                      <Route path="/library" element={<LibraryPage />} />
                      <Route path="/profile" element={<ProfilePage />} />
                      <Route path="*" element={<HomePage />} />
                    </Routes>
                  </AppShell>
                )
              }
            />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
