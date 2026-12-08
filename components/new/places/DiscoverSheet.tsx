import React, { useEffect, useRef, useState } from 'react';
import type { DiscoveryResponse, DiscoveryResult } from '../../../backend_files/discovery/discoveryCore.mjs';
import type { PlacesData } from '../../../hooks/usePlaces';
import { discover, discoveryAvailable } from '../../../services/discovery';
import { searchHits } from '../../../services/placeCapture';
import { errorMessage, toast } from '../../../services/toast';
import { RADII, STATUS_WORD, radiusLabel, saveResult, sourcesText } from '../../../utils/discovery';
import type { SearchHit } from '../../../utils/placeCapture';
import { RpChip, RpEmpty, RpSheet } from '../ui';
import { BookmarkSimple, Check, Globe, MagnifyingGlass, MapPin, NavigationArrow } from '../../ui/hugeicons';
import { CATEGORY_ICON, CATEGORY_LABEL } from './placeUi';
import { cn } from '../../../utils/cn';

/**
 * Discover nearby (WG-06, D-21; UI decision 365): places worth seeing around a point. Your places library and
 * installed Trip Studio packs answer at once; OpenStreetMap and Wikipedia only when asked. Each result lists the
 * sources that know it and why it ranks where it does; a tier is shown only when a pack's editors gave one.
 */

/** Where to look. From a saved place, `placeId` keeps that place itself out of the results. */
export interface DiscoverCenter { lat: number; lon: number; label: string; placeId?: string }

const CATS = ['sight', 'museum', 'nature', 'venue'] as const;
const TIER_LABEL: Record<string, string> = { iconic: 'Iconic', highlight: 'Highlight', 'hidden-gem': 'Hidden gem', standard: 'Listed' };
const PILL = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50';
const metres = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`);

const WherePicker: React.FC<{ onPick: (c: DiscoverCenter) => void }> = ({ onPick }) => {
    const [q, setQ] = useState('');
    const [hits, setHits] = useState<SearchHit[] | null>(null);
    const [busy, setBusy] = useState(false);
    const search = async () => {
        if (!q.trim()) return;
        setBusy(true);
        try { setHits(await searchHits(q.trim())); } catch { setHits([]); } finally { setBusy(false); }
    };
    const nearMe = () => {
        if (!navigator.geolocation) { toast.error('This browser cannot tell where you are.'); return; }
        navigator.geolocation.getCurrentPosition(
            pos => onPick({ lat: pos.coords.latitude, lon: pos.coords.longitude, label: 'where you are' }),
            () => toast.error('Your position is not available. Search for a place instead.'),
            { timeout: 10000, maximumAge: 300000 },
        );
    };
    return (
        <div className="flex flex-col gap-3">
            <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void search(); }}>
                <label className="sr-only" htmlFor="discover-where">Around which place or town?</label>
                <input id="discover-where" value={q} onChange={e => setQ(e.target.value)} placeholder="A town, a hotel, a station…" autoComplete="off"
                    className="min-h-11 min-w-0 flex-1 rounded-full bg-rp-inset px-4 text-sm text-rp-ink outline-none placeholder:text-rp-muted focus-visible:ring-2 focus-visible:ring-rp-muted" />
                <button type="submit" disabled={busy || !q.trim()} className={cn(PILL, 'bg-rp-ink text-rp-on-ink')}><MagnifyingGlass size={16} aria-hidden /> Search</button>
            </form>
            <button type="button" onClick={nearMe} className={cn(PILL, 'self-start bg-rp-inset text-rp-ink hover:bg-rp-line')}><NavigationArrow size={16} aria-hidden /> Near me</button>
            {hits && !hits.length ? <p className="text-sm text-rp-muted">Nothing found. Try another name.</p> : null}
            {hits && hits.length ? (
                <ul className="flex flex-col gap-1" aria-label="Places found">
                    {hits.map((h, i) => (
                        <li key={`${h.name}-${i}`}>
                            <button type="button" onClick={() => onPick({ lat: h.lat, lon: h.lon, label: h.name })} className="flex min-h-11 w-full items-center gap-3 rounded-rp-inset px-3 text-left text-sm text-rp-ink hover:bg-rp-inset">
                                <MapPin size={16} className="shrink-0 text-rp-muted" aria-hidden />
                                <span className="min-w-0 flex-1 truncate">{h.name}{h.subtitle ? <span className="text-rp-muted"> · {h.subtitle}</span> : null}</span>
                            </button>
                        </li>
                    ))}
                </ul>
            ) : null}
        </div>
    );
};

const ResultRow: React.FC<{ r: DiscoveryResult; kept: boolean; saving: boolean; onSave: () => void }> = ({ r, kept, saving, onSave }) => {
    const Icon = r.category ? CATEGORY_ICON[r.category] : Globe;
    const reasons = r.why.filter(w => !/ away$/.test(w));
    return (
        <li className="flex items-start gap-3 rounded-rp-inset bg-rp-inset/60 px-3 py-3">
            <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-rp-surface text-rp-muted"><Icon size={18} aria-hidden /></span>
            <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-rp-ink">
                    {r.name}
                    {r.tier ? <span className="inline-flex h-6 items-center rounded-full bg-rp-mustard px-2.5 text-xs font-medium text-rp-on-mustard">{TIER_LABEL[r.tier]}</span> : null}
                </p>
                <p className="mt-0.5 text-xs text-rp-muted">{metres(r.distanceM)} · {r.category ? CATEGORY_LABEL[r.category] : 'Article'} · {sourcesText(r)}</p>
                {r.facts.summary ? <p className="mt-1 text-sm text-rp-ink">{r.facts.summary}</p> : null}
                {r.facts.hiddenGemReason ? <p className="mt-1 text-sm text-rp-ink">{r.facts.hiddenGemReason}</p> : null}
                {reasons.length ? <p className="mt-1 text-xs text-rp-muted">{reasons.join(' · ')}</p> : null}
                {r.facts.openingHours ? <p className="mt-1 text-xs text-rp-muted">Opening hours on OpenStreetMap: <span className="font-mono">{r.facts.openingHours}</span></p> : null}
                <p className="mt-1 flex flex-wrap gap-x-3 text-xs">
                    {r.sources.filter(s => s.url).map(s => (
                        <a key={`${s.source}:${s.sourceId}`} href={s.url!} target="_blank" rel="noreferrer noopener" className="text-rp-muted underline decoration-rp-line underline-offset-2 hover:text-rp-ink">
                            {s.source === 'osm' ? 'OpenStreetMap' : 'Wikipedia'}
                        </a>
                    ))}
                </p>
            </div>
            {kept ? (
                <span className="inline-flex min-h-11 shrink-0 items-center gap-1.5 px-2 text-sm text-rp-muted"><Check size={16} aria-hidden /> Saved</span>
            ) : (
                <button type="button" onClick={onSave} disabled={saving} aria-label={`Save ${r.name}`} className={cn(PILL, 'shrink-0 bg-rp-surface text-rp-ink hover:bg-rp-line')}>
                    <BookmarkSimple size={16} aria-hidden /> {saving ? 'Saving…' : 'Save'}
                </button>
            )}
        </li>
    );
};

export const DiscoverSheet: React.FC<{ open: boolean; onClose: () => void; data: PlacesData; center: DiscoverCenter | null }> = ({ open, onClose, data, center: initial }) => {
    const [center, setCenter] = useState<DiscoverCenter | null>(initial);
    const [radius, setRadius] = useState<number>(1000);
    const [cat, setCat] = useState<string | null>(null);
    const [live, setLive] = useState(false);
    const [answer, setAnswer] = useState<DiscoveryResponse | null>(null);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState<string | null>(null);
    const [savedKeys, setSavedKeys] = useState<Set<string>>(new Set());
    const seq = useRef(0);

    useEffect(() => { if (open) { setCenter(initial); setAnswer(null); setLive(false); setError(''); setSavedKeys(new Set()); } }, [open, initial]);

    useEffect(() => {
        if (!open || !center || !discoveryAvailable()) return;
        const n = ++seq.current;
        setLoading(true);
        setError('');
        discover({ lat: center.lat, lon: center.lon, r: radius, cats: cat ? [cat] : [], live: live ? ['osm', 'wikipedia'] : [], lang: (navigator.language || 'en').slice(0, 2).toLowerCase() })
            .then(a => { if (n === seq.current) setAnswer(a); })
            .catch(e => { if (n === seq.current) setError(errorMessage(e, "Places nearby couldn't be loaded.")); })
            .finally(() => { if (n === seq.current) setLoading(false); });
    }, [open, center, radius, cat, live]);

    const save = async (r: DiscoveryResult) => {
        setSaving(r.key);
        try {
            await saveResult(r, {
                match: c => data.match(c),
                create: p => data.create(p),
                keep: id => data.keep(id),
                isKept: id => data.savedByPlace.has(id),
            });
            setSavedKeys(s => new Set(s).add(r.key));
            toast.success(`${r.name} saved to your places`);
        } catch (e) {
            toast.error(errorMessage(e, "That place couldn't be saved."));
        } finally { setSaving(null); }
    };

    const shown = answer ? answer.results.filter(r => !center?.placeId || r.placeId !== center.placeId) : [];
    const failed = answer?.sources.filter(s => s.status !== 'ok' && s.status !== 'skipped') ?? [];
    const credits = answer?.sources.filter(s => s.status === 'ok' && s.count > 0 && s.credit) ?? [];

    return (
        <RpSheet open={open} onClose={onClose} title="Discover nearby" subtitle={center ? `Around ${center.label}` : 'Places worth seeing around a point.'} width={520}>
            {!discoveryAvailable() ? (
                <RpEmpty title="Discover needs the server">Local mode has no packs or outside sources to ask.</RpEmpty>
            ) : !center ? (
                <WherePicker onPick={setCenter} />
            ) : (
                <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                        <div role="group" aria-label="Distance" className="flex flex-wrap gap-2">
                            {RADII.map(m => <RpChip key={m} selected={radius === m} onClick={() => setRadius(m)}>{radiusLabel(m)}</RpChip>)}
                        </div>
                        {!initial ? <button type="button" onClick={() => { setCenter(null); setAnswer(null); }} className="ml-auto text-sm text-rp-muted underline underline-offset-2 hover:text-rp-ink">Change place</button> : null}
                    </div>
                    <div role="group" aria-label="Kind of place" className="-m-1 flex gap-2 overflow-x-auto p-1 [scrollbar-width:none]">
                        <RpChip selected={cat === null} onClick={() => setCat(null)}>All</RpChip>
                        {CATS.map(c => <RpChip key={c} selected={cat === c} onClick={() => setCat(cat === c ? null : c)}>{CATEGORY_LABEL[c]}</RpChip>)}
                    </div>
                    {!live ? (
                        <div className="flex flex-col items-start gap-2 rounded-rp-inset bg-rp-inset/60 px-3 py-3">
                            <p className="text-sm text-rp-muted">Showing your places and Trip Studio packs. OpenStreetMap and Wikipedia are asked only when you press.</p>
                            <button type="button" onClick={() => setLive(true)} className={cn(PILL, 'bg-rp-ink text-rp-on-ink')}><Globe size={16} aria-hidden /> Also search OpenStreetMap and Wikipedia</button>
                        </div>
                    ) : null}
                    <div role="status" aria-live="polite" className="text-sm text-rp-muted">
                        {loading ? 'Looking…' : answer ? `${shown.length} ${shown.length === 1 ? 'place' : 'places'} within ${radiusLabel(radius)}${live && answer.liveRadiusM < radius ? ` (outside sources within ${radiusLabel(answer.liveRadiusM)})` : ''}.` : ''}
                        {failed.length ? ` ${failed.map(s => `${s.name} ${STATUS_WORD[s.status]}`).join('; ')}: showing the rest.` : ''}
                    </div>
                    {error ? <p role="alert" className="text-sm text-rp-rust">{error}</p> : null}
                    {answer && !shown.length && !loading ? (
                        <p className="text-sm text-rp-muted">Nothing here yet. Try a larger distance{live ? '' : ', or search OpenStreetMap and Wikipedia'}.</p>
                    ) : null}
                    {shown.length ? (
                        <ul className="flex flex-col gap-2" aria-label="Places nearby">
                            {shown.map(r => (
                                <ResultRow key={r.key} r={r} saving={saving === r.key} onSave={() => void save(r)}
                                    kept={savedKeys.has(r.key) || r.saved || (r.placeId !== null && data.savedByPlace.has(r.placeId))} />
                            ))}
                        </ul>
                    ) : null}
                    {credits.length ? (
                        <p className="text-xs text-rp-muted">
                            {credits.map((s, i) => (
                                <React.Fragment key={s.id}>{i ? ' ' : ''}{s.url ? <a href={s.url} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:text-rp-ink">{s.credit}</a> : s.credit}</React.Fragment>
                            ))}
                        </p>
                    ) : null}
                </div>
            )}
        </RpSheet>
    );
};
