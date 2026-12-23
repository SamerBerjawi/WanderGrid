import React, { useEffect, useMemo, useState } from 'react';
import { RpMapCanvas } from '../../components/new/map/RpMapCanvas';
import { DEFAULT_MAP_APPEARANCE } from '../../types/mapAppearance';
import { fetchPublicMapShare, snapshotToReadOnlyModel, type PublicMapSharePayload } from '../../utils/sharedMap';
import { formatDate } from '../../utils/formatters';
import { Globe, Path } from '../../components/ui/hugeicons';
import '../../components/new/new.css';

/**
 * Unauthenticated read-only viewer for explicit opt-in public map snapshots (`/m/:token`).
 * Never calls authenticated APIs and inserts a noindex meta tag while mounted (STORY-04).
 */
export const SharedMapPage: React.FC<{ token: string }> = ({ token }) => {
    const [payload, setPayload] = useState<PublicMapSharePayload | null>(null);
    const [loading, setLoading] = useState(true);
    const [notFound, setNotFound] = useState(false);

    useEffect(() => {
        const meta = document.createElement('meta');
        meta.name = 'robots';
        meta.content = 'noindex, nofollow';
        document.head.appendChild(meta);
        return () => {
            meta.remove();
        };
    }, []);

    useEffect(() => {
        let alive = true;
        setLoading(true);
        setNotFound(false);
        fetchPublicMapShare(token)
            .then(res => {
                if (!alive) return;
                if (!res) setNotFound(true);
                else setPayload(res);
                setLoading(false);
            })
            .catch(() => {
                if (!alive) return;
                setNotFound(true);
                setLoading(false);
            });
        return () => { alive = false; };
    }, [token]);

    const model = useMemo(
        () => (payload ? snapshotToReadOnlyModel(payload.snapshot) : null),
        [payload],
    );

    if (loading) {
        return (
            <main className="rp-root flex min-h-dvh items-center justify-center bg-rp-canvas p-6 font-rp text-rp-ink">
                <p className="text-sm text-rp-muted">Loading shared map snapshot…</p>
            </main>
        );
    }

    if (notFound || !payload || !model) {
        return (
            <main className="rp-root flex min-h-dvh items-center justify-center bg-rp-canvas p-6 font-rp text-rp-ink">
                <div className="max-w-md rounded-rp-card bg-rp-surface p-6 text-center rp-shadow-float">
                    <h1 className="text-lg font-semibold text-rp-ink">Shared map unavailable</h1>
                    <p className="mt-2 text-sm text-rp-muted">
                        This snapshot link may have expired, been revoked by its owner, or does not exist.
                    </p>
                </div>
            </main>
        );
    }

    const { snapshot } = payload;

    return (
        <div className="rp-root relative h-dvh w-full overflow-hidden bg-rp-canvas font-rp text-rp-ink">
            <RpMapCanvas
                className="absolute inset-0"
                model={model}
                mode={snapshot.mode}
                appearance={{
                    ...DEFAULT_MAP_APPEARANCE,
                    routeTracing: false,
                    citySize: snapshot.places.length > 0 ? 'small' : 'off',
                    airportSize: 'off',
                }}
                isDark={document.documentElement.classList.contains('dark')}
                visitedCountryCodes={snapshot.countries}
                countryStatusMap={{}}
                visitedPlaces={[]}
                openAipAvailable={false}
                padding={{ top: 96, right: 24, bottom: 72, left: 24 }}
            />

            <header className="pointer-events-none absolute inset-x-0 top-[calc(16px+env(safe-area-inset-top,0px))] z-float flex justify-center px-4">
                <div className="pointer-events-auto flex max-w-[calc(100vw-24px)] flex-wrap items-center gap-4 rounded-rp-card bg-rp-surface/95 px-3.5 py-2.5 rp-shadow-raised backdrop-blur-md sm:px-5 sm:py-3">
                    <div>
                        <p className="text-2xs font-semibold uppercase tracking-wide text-rp-muted">
                            Shared travel snapshot{snapshot.redactPrecise ? ' · Redacted coordinates' : ''}
                        </p>
                        <h1 className="text-base font-semibold text-rp-ink">{snapshot.title}</h1>
                    </div>
                    <span className="h-5 w-px bg-rp-line" aria-hidden />
                    <div className="rp-tabular flex items-center gap-3 text-xs text-rp-muted">
                        <span className="inline-flex items-center gap-1 text-rp-ink">
                            <Globe size={14} aria-hidden />
                            {snapshot.totals.countriesCount} countries
                        </span>
                        <span className="inline-flex items-center gap-1 text-rp-ink">
                            <Path size={14} aria-hidden />
                            {snapshot.totals.journeys.toLocaleString('en-US')} {snapshot.totals.journeys === 1 ? 'journey' : 'journeys'} · {snapshot.totals.distanceKm.toLocaleString('en-US')} km
                        </span>
                    </div>
                </div>
            </header>

            <footer className="pointer-events-none absolute inset-x-4 bottom-[calc(48px+env(safe-area-inset-bottom,0px))] z-float sm:right-auto">
                <div className="max-w-[calc(100vw-32px)] truncate rounded-full bg-rp-surface/95 px-4 py-2 text-2xs text-rp-muted rp-shadow-soft">
                    Shared on {formatDate(payload.createdAt, 'short-with-year')}
                    {payload.expiresAt ? ` · Expires ${formatDate(payload.expiresAt, 'short-with-year')}` : ''}
                </div>
            </footer>
        </div>
    );
};

export default SharedMapPage;
