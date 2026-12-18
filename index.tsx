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

// Handle dynamic import failure when chunks change after a build
if (typeof window !== 'undefined') {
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