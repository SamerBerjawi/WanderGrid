
import React, { useState, useEffect, lazy, Suspense } from 'react';
import { LiveTravel } from './views/new/LiveTravel';
import { askPersistence, purgeOffline } from './services/offlinePack';
import { updateAppBadge } from './hooks/useAppBadge';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { User } from './types';
import { resolveRoute, navPathFor, PATHS, type Route } from './utils/routes';
import { useModules } from './hooks/useModules';
import { MODULES, hiddenNavPaths, moduleOfPage } from './utils/modules';
import { dataService } from './services/mockDb';
import { TabKeepAlive } from './components/new/TabKeepAlive';
import { scheduleIdlePrewarm } from './utils/routePrewarm';

const KEEP_ALIVE_TABS = new Set(['dashboard', 'trips', 'flights', 'calendar', 'atlas', 'activities', 'roadtrips']);

// Lazy load views to split the bundle and improve performance
// Pages (UI_UX_DESIGN_REFERENCE.md §5.0), inside ShellNew. Signed-out visitors always need the sign-in
// screen: start fetching it immediately instead of after the app shell has rendered (removes one round trip
// from the login page's LCP).
const loadMap = () => import('./views/new/MapNew');
const loadAtlas = () => import('./views/new/AtlasNew');
const loadTrips = () => import('./views/new/TripsNew');
const loadDashboard = () => import('./views/new/DashboardNew');
const loadFlights = () => import('./views/new/FlightsNew');
const loadCalendar = () => import('./views/new/CalendarNew');

const ShellNew = lazy(() => import('./components/new/ShellNew').then(m => ({ default: m.ShellNew })));
const MapNew = lazy(() => loadMap().then(m => ({ default: m.MapNew })));
const StudioNew = lazy(() => import('./views/new/StudioNew').then(m => ({ default: m.StudioNew })));
const ActivitiesNew = lazy(() => import('./views/new/ActivitiesNew').then(m => ({ default: m.ActivitiesNew })));
const AtlasNew = lazy(() => loadAtlas().then(m => ({ default: m.AtlasNew })));
const TripsNew = lazy(() => loadTrips().then(m => ({ default: m.TripsNew })));
const TripNew = lazy(() => import('./views/new/TripNew').then(m => ({ default: m.TripNew })));
const DashboardNew = lazy(() => loadDashboard().then(m => ({ default: m.DashboardNew })));
const FlightsNew = lazy(() => loadFlights().then(m => ({ default: m.FlightsNew })));
const RoadTripsNew = lazy(() => import('./views/new/RoadTripsNew').then(m => ({ default: m.RoadTripsNew })));
const CalendarNew = lazy(() => loadCalendar().then(m => ({ default: m.CalendarNew })));
const MemberNew = lazy(() => import('./views/new/MemberNew').then(m => ({ default: m.MemberNew })));
const SettingsNew = lazy(() => import('./views/new/SettingsNew').then(m => ({ default: m.SettingsNew })));
const loadAuth = () => import('./views/new/AuthNew');
try { if (!localStorage.getItem('wandergrid_session_token')) void loadAuth(); } catch (e) {}
const AuthNew = lazy(() => loadAuth().then(m => ({ default: m.AuthNew })));
const NotFoundNew = lazy(() => import('./components/new/NotFoundNew').then(m => ({ default: m.NotFoundNew })));
const ModuleOffNew = lazy(() => import('./components/new/ModuleOffNew').then(m => ({ default: m.ModuleOffNew })));

import { PWAInstallBanner } from './components/PWAInstallBanner';
import { Toaster } from './components/Toaster';
import { ConfirmHost } from './components/ConfirmHost';
import { toast, errorMessage } from './services/toast';

/** Reads the current location. An alias (`-new`, `?view=`) is replaced by its canonical URL right away. */
const readRoute = (): Route => {
    try {
        const route = resolveRoute(window.location.pathname, window.location.search);
        if (route.redirectTo) {
            window.history.replaceState(window.history.state, '', `${route.redirectTo}${window.location.hash}`);
            return resolveRoute(window.location.pathname, window.location.search);
        }
        return route;
    } catch (e) {
        console.warn('Failed to parse URL state', e);
        return { page: 'dashboard', redirectTo: null };
    }
};

import ViewSkeleton from './components/skeletons/ViewSkeleton';

// Content-shaped New-style skeleton fallback for lazy components
const ViewLoader: React.FC<{ view?: string; fullScreen?: boolean }> = ({ view = 'dashboard', fullScreen }) => (
    <ViewSkeleton view={view} fullScreen={fullScreen} />
);

const sessionId = (raw: string | null): string | undefined => {
    try { return JSON.parse(raw || 'null')?.id; } catch { return undefined; }
};

export default function App() {
  const [route, setRoute] = useState<Route>(readRoute);
  const [theme, setTheme] = useState<'light' | 'dark' | 'auto'>('dark');
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isAuthReady, setIsAuthReady] = useState<boolean>(false);
  // Optional modules off for the workspace or hidden from this member's menu (WG-01).
  const modules = useModules(currentUser?.id);

  // Every in-app link goes through here: push the path (once), then re-read the location, which also
  // replaces an alias such as a `-new` URL with its canonical path.
  const navigateTo = (path: string) => {
      try {
          if (`${window.location.pathname}${window.location.search}` !== path) window.history.pushState({}, '', path);
      } catch (e) {
          console.debug("URL update blocked by environment.");
      }
      setRoute(readRoute());
  };

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as { standalone?: boolean }).standalone === true;
    if (isStandalone) askPersistence();
  }, []);

  // Pre-warm sibling primary tab chunks during idle time once signed in (Stage 7)
  useEffect(() => {
    if (!currentUser) return;
    const hidden = new Set(hiddenNavPaths(modules.disabled, modules.hidden));
    const candidates = [
      { key: 'dashboard', path: '/dashboard', load: loadDashboard },
      { key: 'trips', path: '/trips', load: loadTrips },
      { key: 'flights', path: '/flights', load: loadFlights },
      { key: 'calendar', path: '/calendar', load: loadCalendar },
      { key: 'atlas', path: '/atlas', load: loadAtlas },
      { key: 'map', path: '/map', load: loadMap },
    ].filter(item => item.key !== route.page && !hidden.has(item.path));
    return scheduleIdlePrewarm(candidates.map(({ key, load }) => ({ key, load })));
  }, [currentUser, modules, route.page]);

  useEffect(() => {
      const handlePopState = () => setRoute(readRoute());
      window.addEventListener('popstate', handlePopState);
      return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    const applySettings = (settings: any) => {
      let personal: string | null = null;
      try { personal = localStorage.getItem('wandergrid_theme_preference'); } catch (e) {}
      if (personal === 'light' || personal === 'dark' || personal === 'auto') setTheme(personal);
      else if (settings?.theme) setTheme(settings.theme);
    };

    dataService.getWorkspaceSettings().then(applySettings).catch(err => {
      console.warn("Failed to load workspace settings:", err);
    });

    const handleSettingsUpdated = (e: any) => {
      if (e?.detail) applySettings(e.detail);
    };

    window.addEventListener('wandergrid_settings_updated', handleSettingsUpdated);
    return () => window.removeEventListener('wandergrid_settings_updated', handleSettingsUpdated);
  }, []);
    
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
        if (event.storageArea !== localStorage) return;
        if (event.key === null || (event.key === 'wandergrid_session_user' && sessionId(event.oldValue) !== sessionId(event.newValue))) {
            setCurrentUser(null);
            setIsAuthReady(true);
            if (localStorage.getItem('wandergrid_session_user')) window.location.reload();
        }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('demo') === '1' && !localStorage.getItem('wandergrid_session_user')) {
      const demoUser = { id: 'admin-auto', name: 'Admin User', email: 'admin@wandergrid.app', role: 'Admin' as const };
      localStorage.setItem('wandergrid_session_user', JSON.stringify(demoUser));
      setCurrentUser(demoUser as any);
      setIsAuthReady(true);
      return;
    }
    const storedUserStr = localStorage.getItem('wandergrid_session_user');
    if (storedUserStr) {
        try {
            const parsedUser = JSON.parse(storedUserStr);
            if (route.page === 'travel' && !navigator.onLine && parsedUser?.id &&
                (!dataService.isDatabaseMode() || localStorage.getItem('wandergrid_session_token'))) {
                setCurrentUser(parsedUser);
                setIsAuthReady(true);
            }
            dataService.getSessionUser(parsedUser).then(matched => {
                if (sessionId(localStorage.getItem('wandergrid_session_user')) !== parsedUser.id) return;
                if (matched) {
                    setCurrentUser(matched);
                    localStorage.setItem('wandergrid_session_user', JSON.stringify(matched));
                } else {
                    // The account is gone or the session was revoked: sign out (never switch identity).
                    setCurrentUser(null);
                    localStorage.removeItem('wandergrid_session_user');
                    localStorage.removeItem('wandergrid_session_token');
                }
                setIsAuthReady(true);
            }).catch(err => {
                if (sessionId(localStorage.getItem('wandergrid_session_user')) !== parsedUser.id) return;
                console.warn("Roster validation offline, logging in from cache:", err);
                setCurrentUser(parsedUser);
                setIsAuthReady(true);
            });
        } catch (e) {
            localStorage.removeItem('wandergrid_session_user');
            localStorage.removeItem('wandergrid_session_token');
            setIsAuthReady(true);
        }
    } else {
        setIsAuthReady(true);
    }
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const applyTheme = (currentTheme: 'light' | 'dark' | 'auto') => {
        let isDark = false;
        if (currentTheme === 'dark') {
            isDark = true;
        } else if (currentTheme === 'light') {
            isDark = false;
        } else {
            isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
        }
        root.classList.toggle('dark', isDark);
        // A Golden Hour / Departure Board choice stored by the removed interface is ignored; drop its classes.
        root.classList.remove('theme-golden', 'theme-board');

        // Update meta theme-color for iOS / Android PWA status bar & macOS window titlebar
        const metaThemeColor = document.getElementById('theme-color-meta');
        if (metaThemeColor) {
            metaThemeColor.setAttribute('content', isDark ? '#111412' : '#EBE8E1');
        }
        document.querySelectorAll('meta[name="theme-color"]').forEach(el => {
            el.setAttribute('content', isDark ? '#111412' : '#EBE8E1');
        });
    };
    
    applyTheme(theme);

    if (theme === 'auto') {
        const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
        const handler = () => applyTheme('auto');
        mediaQuery.addEventListener('change', handler);
        return () => mediaQuery.removeEventListener('change', handler);
    }
  }, [theme]);

  // The workspace theme is an admin setting; other users keep their choice in this browser only.
  // A personal preference wins over the workspace theme on load, so every explicit choice must update it too;
  // otherwise a stale preference (for example the dark one the Board theme sets) overrides later toggles.
  const applyPersonalTheme = (newTheme: 'light' | 'dark' | 'auto') => {
      setTheme(newTheme);
      try { localStorage.setItem('wandergrid_theme_preference', newTheme); } catch (e) {}
  };

  const handleThemeChange = (newTheme: 'light' | 'dark' | 'auto') => {
      applyPersonalTheme(newTheme);
      if (currentUser?.role !== 'Admin') return;
      dataService.updateWorkspaceSettings({ theme: newTheme }).catch(err => {
          toast.error(`Couldn't save the theme: ${errorMessage(err)}`);
      });
  };

  const handleLogin = (user: User) => {
      setCurrentUser(user);
      localStorage.setItem('wandergrid_session_user', JSON.stringify(user));
  };

  // Explicit sign-out returns to the Dashboard; an expired/invalid session keeps the current URL so
  // signing in again lands on the page the user was trying to open.
  const handleLogout = (options?: { keepLocation?: boolean }) => {
      // Signing out removes this account's offline copies (WG-15); an expired session keeps them for the same member.
      if (!options?.keepLocation && currentUser?.id) purgeOffline(currentUser.id);
      updateAppBadge(0);
      void dataService.logout(); // reads the token synchronously before it is cleared below
      setCurrentUser(null);
      setIsAuthReady(true);
      localStorage.removeItem('wandergrid_session_user');
      localStorage.removeItem('wandergrid_session_token');
      if (!options?.keepLocation) navigateTo(PATHS.home);
  };

  // Async failures in event handlers bypass error boundaries; surface them instead of failing silently.
  useEffect(() => {
    const onUnhandled = (event: PromiseRejectionEvent) => {
      const reason: any = event.reason;
      if (reason?.name === 'AbortError' || reason?.status === 401) return; // aborted requests / sign-out flow
      console.error('Unhandled async error:', reason);
      toast.error(errorMessage(reason, 'Something went wrong. Please try again.'));
    };
    window.addEventListener('unhandledrejection', onUnhandled);
    return () => window.removeEventListener('unhandledrejection', onUnhandled);
  }, []);

  useEffect(() => {
    const handleUnauthorized = () => {
        toast.info('Your session ended. Sign in again to continue.', { key: 'session-ended' });
        handleLogout({ keepLocation: true });
    };
    window.addEventListener('wandergrid-unauthorized', handleUnauthorized);
    window.addEventListener('wandergrid:unauthorized', handleUnauthorized);
    return () => {
        window.removeEventListener('wandergrid-unauthorized', handleUnauthorized);
        window.removeEventListener('wandergrid:unauthorized', handleUnauthorized);
    };
  }, []);

  // A trip opens on its page; standalone flights/road trips go to their own pages.
  const openTripNew = (id: string) => navigateTo(
      id.startsWith('independent-flight-') ? PATHS.flights
          : id.startsWith('independent-road-trip-') ? PATHS.roadtrips
              : PATHS.trip(id)
  );
  const openMemberNew = (id: string) => navigateTo(PATHS.member(id));

  if (!isAuthReady) {
      return <ViewLoader view={route.page} fullScreen />;
  }

  // Signed out: AuthNew in place on any URL, so a deep link survives signing in.
  if (!currentUser) {
      return (
        <Suspense fallback={<ViewLoader fullScreen />}>
          <AuthNew
            preview={false}
            isDark={theme === 'dark' || (theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches)}
            onThemeChange={t => handleThemeChange(t)}
            onClosePreview={() => undefined}
            onLogin={handleLogin}
          />
          <Toaster />
          <ConfirmHost />
        </Suspense>
      );
  }

  if (route.page === 'travel' && route.id) {
      const id = route.id;
      return (
          <AppErrorBoundary routeKey={PATHS.travel(id)} onResetToDashboard={() => navigateTo(PATHS.trips)}>
              <LiveTravel key={`${currentUser.id}:${id}`} tripId={id} memberId={currentUser.id}
                  onBack={() => navigateTo(navigator.onLine ? PATHS.trip(id) : PATHS.trips)} />
          </AppErrorBoundary>
      );
  }

  const isDarkMode = theme === 'dark' || (theme === 'auto' && typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches);

  const page = route.page;
  const off = (id: string) => modules.disabled.includes(id as never);
  const pageModule = moduleOfPage(page);
  const pageOff = pageModule && off(pageModule) ? MODULES.find(m => m.id === pageModule) ?? null : null;
  const openStudio = off('studio') ? undefined : (draftId?: string) => navigateTo(draftId ? PATHS.studioDraft(draftId) : PATHS.studio);
  return (
        <Suspense fallback={<ViewLoader view={page} fullScreen />}>
          <ShellNew
            key={currentUser.id}
            currentPath={navPathFor(page)}
            onNavigate={navigateTo}
            user={currentUser}
            isDark={isDarkMode}
            onThemeChange={t => handleThemeChange(t)}
            onLogout={() => handleLogout()}
            localMode={!dataService.isDatabaseMode()}
            fullBleed={page === 'map'}
            hideBrandOnMobile={page === 'map'}
            hiddenPaths={hiddenNavPaths(modules.disabled, modules.hidden)}
          >
            <TabKeepAlive
              activeKey={!pageOff && KEEP_ALIVE_TABS.has(page) ? page : null}
              userKey={currentUser.id}
              disabledKeys={new Set(modules.disabled)}
              renderTab={tabKey => (
                <AppErrorBoundary routeKey={`new-${tabKey}`} onResetToDashboard={() => navigateTo(PATHS.home)}>
                  <Suspense fallback={<ViewLoader view={tabKey} />}>
                    {tabKey === 'atlas' ? <AtlasNew onTripClick={openTripNew} /> : null}
                    {tabKey === 'activities' ? <ActivitiesNew /> : null}
                    {tabKey === 'trips' ? <TripsNew memberId={currentUser.id} onTripClick={openTripNew} onOpenStudio={openStudio ? () => openStudio() : undefined} /> : null}
                    {tabKey === 'dashboard' ? <DashboardNew onTripClick={openTripNew} onMemberClick={openMemberNew} /> : null}
                    {tabKey === 'flights' ? <FlightsNew onTripClick={openTripNew} /> : null}
                    {tabKey === 'roadtrips' ? <RoadTripsNew onTripClick={openTripNew} /> : null}
                    {tabKey === 'calendar' ? <CalendarNew onTripClick={openTripNew} onMemberClick={openMemberNew} onNavigate={navigateTo} /> : null}
                  </Suspense>
                </AppErrorBoundary>
              )}
            />
            {!KEEP_ALIVE_TABS.has(page) || pageOff ? (
              <AppErrorBoundary routeKey={`new-${page}-${route.id ?? ''}`} onResetToDashboard={() => navigateTo(PATHS.home)}>
                <Suspense fallback={<ViewLoader view={page} />}>
                  {pageOff ? (
                    <ModuleOffNew
                      label={pageOff.label}
                      isAdmin={currentUser.role === 'Admin'}
                      onHome={() => navigateTo(PATHS.home)}
                      onSettings={() => {
                        try { localStorage.setItem('wandergrid_settings_new_tab', 'features'); } catch { /* storage unavailable: Settings opens on its first section */ }
                        navigateTo(PATHS.settings);
                      }}
                    />
                  ) : null}
                  {page === 'map' && !pageOff ? <MapNew onTripClick={openTripNew} onOpenAtlas={() => navigateTo(PATHS.atlas)} onOpenActivities={off('activities') ? undefined : () => navigateTo(PATHS.activities)} onOpenStudio={openStudio} onThemeChange={t => handleThemeChange(t)} /> : null}
                  {page === 'studio' && !pageOff ? <StudioNew key={route.id ?? ''} draftId={route.id} onOpenTrip={openTripNew} /> : null}
                  {page === 'settings' ? <SettingsNew theme={theme} isDark={isDarkMode} onThemeChange={t => handleThemeChange(t)} onOpenMember={openMemberNew} onNavigate={navigateTo} /> : null}
                  {page === 'member' && route.id ? (
                    <MemberNew
                      key={route.id}
                      memberId={route.id}
                      onBack={() => (window.history.length > 1 ? window.history.back() : navigateTo(PATHS.trips))}
                      onOpenTrip={openTripNew}
                      onLogout={() => handleLogout()}
                      onOpenLeaveSettings={() => {
                        try { localStorage.setItem('wandergrid_settings_new_tab', 'leave'); } catch { /* storage unavailable: Settings opens on its first section */ }
                        navigateTo(PATHS.settings);
                      }}
                    />
                  ) : null}
                  {page === 'trip' && route.id ? (
                    <TripNew memberId={currentUser.id} key={route.id} tripId={route.id} onOpenMember={openMemberNew} onBack={() => navigateTo(PATHS.trips)} onOpenStudio={off('studio') ? undefined : draftId => navigateTo(`${PATHS.studioDraft(draftId)}?view=plan`)} />
                  ) : null}
                  {page === 'notfound' ? <NotFoundNew onHome={() => navigateTo(PATHS.home)} /> : null}
                </Suspense>
              </AppErrorBoundary>
            ) : null}
          </ShellNew>
          <PWAInstallBanner />
          <Toaster />
          <ConfirmHost />
        </Suspense>
  );
}
