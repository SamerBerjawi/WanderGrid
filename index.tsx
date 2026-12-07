import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import './styles.css';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { sharedTokenFrom } from './utils/sharedTrip';
import { sharedMapTokenFrom } from './utils/sharedMap';

// Public trip and map snapshot links open on their own standalone pages, with no sign-in and none of the app chrome around them.
const SharedTripPage = lazy(() => import('./views/new/SharedTrip').then(m => ({ default: m.SharedTripPage })));
const SharedMapPage = lazy(() => import('./views/new/SharedMapPage').then(m => ({ default: m.SharedMapPage })));
const sharedToken = sharedTokenFrom(window.location.pathname);
const sharedMapToken = sharedMapTokenFrom(window.location.pathname);

const originalWarn = console.warn;
console.warn = (...args) => {
  if (args[0] && typeof args[0] === 'string' && args[0].includes('Clock: This module has been deprecated')) {
    return;
  }
  originalWarn(...args);
};

// Automatically reload when a new service worker version is installed and takes control
if (typeof window !== 'undefined') {
  if ('serviceWorker' in navigator) {
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!refreshing) {
        refreshing = true;
        window.location.reload();
      }
    });
  }

  // Handle dynamic import failure when chunks change after a build
  window.addEventListener('vite:preloadError', () => {
    window.location.reload();
  });
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <ErrorBoundary>
      {sharedToken
        ? <Suspense fallback={null}><SharedTripPage token={sharedToken} /></Suspense>
        : sharedMapToken
          ? <Suspense fallback={null}><SharedMapPage token={sharedMapToken} /></Suspense>
          : <App />}
    </ErrorBoundary>
  </React.StrictMode>
);