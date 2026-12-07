import React, { useEffect, useState } from 'react';
import type { StudioLiveDetails, StudioLiveResult } from '../../../types/tripStudio';
import { studio } from '../../../services/tripStudio';
import { errorMessage } from '../../../services/toast';
import { formatDate } from '../../../utils/formatters';
import { ArrowSquareOut, Info, Pulse } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';

/**
 * Phase 4 (docs/TRIP_STUDIO.md section 11): what outside sources say about a place right now. Fetched only when the
 * member asks (paid sources bill per call), each source in its own block with its own credit and link back, in the
 * registry's order. Ratings are never combined, compared or used to rank anything.
 */

const LINK_LABEL: Record<string, string> = { tripadvisor: 'Read reviews on Tripadvisor', google: 'Open in Google Maps', wikipedia: 'Read on Wikipedia', osm: 'View on OpenStreetMap', commons: 'More photos nearby on Commons' };
const PILL = 'inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-rp-muted';

const monthYear = (iso: string | null) => (iso ? formatDate(iso, 'month-year') : '');

const Rating: React.FC<{ d: StudioLiveDetails }> = ({ d }) => {
    if (d.rating == null) return null;
    const count = d.reviewCount != null ? ` (${d.reviewCount.toLocaleString('en-US')} reviews)` : '';
    // Tripadvisor's own bubble image (it carries their mark), on white as their display rules ask; never redrawn.
    if (d.provider === 'tripadvisor' && d.ratingImage) {
        return (
            <p className="flex flex-wrap items-center gap-2 text-sm text-rp-ink">
                <span className="inline-flex rounded bg-white px-1.5 py-1"><img src={d.ratingImage} alt={`${d.rating} of 5 bubbles`} className="h-5 w-auto" loading="lazy" referrerPolicy="no-referrer" /></span>
                <span className="rp-tabular text-rp-muted">{count.trim()}</span>
            </p>
        );
    }
    return <p className="rp-tabular text-sm text-rp-ink">{d.rating.toFixed(1)} of 5{d.provider === 'tripadvisor' ? ' bubbles' : ' stars'}<span className="text-rp-muted">{count}</span></p>;
};

const Block: React.FC<{ r: StudioLiveResult }> = ({ r }) => {
    const d = r.details;
    if (r.status !== 'ok' || !d) {
        return (
            <li className="flex items-start gap-2 rounded-rp-inset bg-rp-inset/60 p-3 text-xs text-rp-muted">
                <span className="font-medium text-rp-ink">{r.name}</span>
                <span className={cn('min-w-0', r.status === 'error' && 'text-rp-rust')}>{r.message || 'Nothing to show'}</span>
            </li>
        );
    }
    return (
        <li className="flex flex-col gap-2 rounded-rp-inset bg-rp-inset/60 p-3">
            <div className="flex items-baseline justify-between gap-3">
                <h4 className="text-sm font-medium text-rp-ink">{r.name}</h4>
                {d.asOf ? <span className="text-2xs text-rp-muted">Fetched {formatDate(d.asOf, 'short')}</span> : null}
            </div>
            <Rating d={d} />
            {d.ranking ? <p className="text-sm text-rp-ink">{d.ranking}<span className="block text-xs text-rp-muted">According to Tripadvisor travellers as of {monthYear(d.asOf)}</span></p> : null}
            {d.status ? <p className="text-sm font-medium text-rp-rust">{d.status}</p> : null}
            {d.openNow != null ? <p className="text-sm text-rp-ink">{d.openNow ? 'Open now' : 'Closed now'}</p> : null}
            {d.priceLevel ? <p className="text-sm text-rp-ink">Price level {d.priceLevel}</p> : null}
            {d.summary ? <p className="text-sm leading-relaxed text-rp-ink">{d.summary}</p> : null}
            {d.facts?.length ? (
                <dl className="flex flex-col">
                    {d.facts.map(f => (
                        <div key={f.label} className="flex items-start justify-between gap-4 border-b border-rp-line/60 py-1.5 last:border-b-0">
                            <dt className="text-xs text-rp-muted">{f.label}</dt>
                            <dd className="text-right text-sm text-rp-ink">{f.value}</dd>
                        </div>
                    ))}
                </dl>
            ) : null}
            {d.checked ? <p className="text-xs text-rp-muted">Last checked by a mapper: {d.checked}</p> : null}
            {d.photos?.length ? (
                <ul className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
                    {d.photos.map(ph => (
                        <li key={ph.file} className="w-48 shrink-0 snap-start">
                            <a href={ph.url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-rp-inset bg-rp-inset">
                                <img src={ph.thumb} alt={ph.file.replace(/\.[a-z]+$/i, '').replace(/_/g, ' ')} loading="lazy" referrerPolicy="no-referrer" className="aspect-[4/3] w-full object-cover" />
                            </a>
                            <p className="mt-1 truncate text-2xs text-rp-muted" title={`${ph.author}, ${ph.license}`}>{ph.author}, {ph.license}</p>
                        </li>
                    ))}
                </ul>
            ) : null}
            {d.hours?.length ? (
                <details className="text-sm text-rp-ink">
                    <summary className="flex min-h-11 cursor-pointer items-center">Opening hours</summary>
                    <ul className="flex flex-col gap-0.5 pb-1 text-xs text-rp-muted">{d.hours.map(h => <li key={h}>{h}</li>)}</ul>
                </details>
            ) : null}
            <div className="flex flex-wrap items-center gap-x-3">
                {d.url ? <a className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-rp-ink underline decoration-rp-line underline-offset-2" href={d.url} target="_blank" rel="noopener noreferrer">{LINK_LABEL[r.provider]} <ArrowSquareOut size={14} aria-hidden /></a> : null}
                {d.website ? <a className="inline-flex min-h-11 items-center gap-1 text-sm text-rp-muted underline decoration-rp-line underline-offset-2" href={d.website} target="_blank" rel="noopener noreferrer">Website <ArrowSquareOut size={14} aria-hidden /></a> : null}
            </div>
            <p className="text-2xs text-rp-muted">{r.credit}</p>
        </li>
    );
};

export const LiveDetails: React.FC<{ placeId: string }> = ({ placeId }) => {
    const [results, setResults] = useState<StudioLiveResult[] | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    useEffect(() => { setResults(null); setError(''); }, [placeId]);
    const local = studio.isLocal();

    const load = async () => {
        setBusy(true); setError('');
        try { setResults(await studio.livePlace(placeId)); } catch (e) { setError(errorMessage(e, 'Could not reach the sources.')); } finally { setBusy(false); }
    };

    return (
        <section className="flex flex-col gap-2" aria-labelledby={`live-${placeId}`}>
            <h3 id={`live-${placeId}`} className="text-xs font-medium text-rp-muted">Live details</h3>
            {results ? (
                <ul className="flex flex-col gap-2" aria-live="polite">{results.map(r => <Block key={r.provider} r={r} />)}</ul>
            ) : (
                <div className="flex flex-col items-start gap-2 rounded-rp-inset bg-rp-inset/60 p-3">
                    <p className="text-xs text-rp-muted">Ratings, hours, access details, photos and a summary from Tripadvisor, Google Maps, Wikipedia, OpenStreetMap and Wikimedia Commons, fetched now and shown each on its own. Not part of the pack.</p>
                    <button type="button" disabled={busy || local} onClick={() => void load()} className={cn(PILL, 'bg-rp-ink text-rp-on-ink disabled:opacity-50')}>
                        <Pulse size={16} aria-hidden /> {busy ? 'Checking…' : local ? 'Needs the server' : 'Check live details'}
                    </button>
                </div>
            )}
            {error ? <p className="text-sm text-rp-rust" role="status">{error}</p> : null}
            {results ? <p className="flex items-start gap-1.5 text-xs text-rp-muted"><Info size={14} className="mt-px shrink-0" aria-hidden />Each source speaks for itself: ratings are never mixed or used to rank places.</p> : null}
        </section>
    );
};

export default LiveDetails;
