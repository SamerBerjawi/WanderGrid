import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DraftEdits, PackDraftDetail, PackDraftSummary, PackFocus, SeasonEdit, WikidataSearchResult } from '../../../types/tripStudio';
import { studio } from '../../../services/tripStudio';
import { errorMessage, toast } from '../../../services/toast';
import { formatDate } from '../../../utils/formatters';
import { RpSheet } from '../ui';
import { ArrowLeft, ArrowSquareOut, ArrowsClockwise, Check, Plus, Sparkle, Trash, WarningCircle, X } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';
import { StudioMap, type StudioMapPoint } from './StudioMap';
import { allZones, countryName, countryOptions, mainZone, validZone, zonesOf } from '../../../utils/countryZones';
import {
    leftOut, removeAdded, reviewCounts, reviewModel, ruleText, seasonId, setEdit, STEP_TEXT, wikidataUrl,
    type ReviewDestination, type ReviewPlace, type Triple,
} from '../../../utils/packDraftView';
import { editsProblem } from '../../../backend_files/tripStudio/packDraftCore.mjs';
import { PRIORITIES, SEASON_KINDS } from '../../../backend_files/tripStudio/packCore.mjs';

/**
 * Build a destination pack in the app (WG-29, decision D-34; docs/TRIP_STUDIO.md section 13). An admin picks one or
 * more countries (and, for a region, its Wikivoyage article); the server reads Wikivoyage, Wikidata, Commons,
 * OpenStreetMap and Open-Meteo and applies the written rules. The review shows what the rules picked and why, what they
 * left out, and lets the admin switch things off, rename, rewrite, change nights, durations and priority, add a place
 * by its Wikidata id and add a sourced season, then publish. Admins only, server mode only.
 */

const BTN = 'inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50';
const FIELD = 'min-h-11 w-full rounded-rp-inset bg-rp-inset px-3 ring-1 ring-inset ring-rp-line text-sm text-rp-ink outline-none placeholder:text-rp-muted focus-visible:ring-2 focus-visible:ring-rp-muted';
const SMALL = 'min-h-11 w-16 rounded-rp-inset bg-rp-inset px-2 ring-1 ring-inset ring-rp-line text-center text-sm text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted rp-tabular';
const LINK = 'underline decoration-rp-line underline-offset-2 hover:text-rp-ink';

const STATUS_TEXT: Record<PackDraftSummary['status'], string> = { building: 'Building…', ready: 'Ready to review', failed: 'Build failed', cancelled: 'Cancelled' };
const PRIORITY_TEXT: Record<string, string> = { iconic: 'Iconic', highlight: 'Highlight', standard: 'Standard', 'hidden-gem': 'Hidden gem' };
const KIND_TEXT: Record<string, string> = { phenology: 'Nature (blossom, foliage…)', event: 'Event or festival', operating: 'Open season' };
const FOCUS_TEXT: Record<PackFocus, { label: string; hint: string }> = {
    balanced: { label: 'Balanced (cities, culture & outdoors)', hint: 'Mixes main sights with up to 2 nearby hiking trails or nature spots within 15 km.' },
    'nature-hiking': { label: 'Hiking & Nature', hint: 'Searches up to 25 km for hiking routes, peaks, waterfalls and nature reserves and reserves outdoor slots.' },
    culture: { label: 'Culture & Cities', hint: 'Prioritises museums, landmarks and city sights within 10 km without extra OSM trail routes.' },
};
const defaultOptionsForFocus = (f: PackFocus) => ({
    includeTrails: f !== 'culture',
    natureRadiusKm: f === 'nature-hiking' ? 25 : f === 'culture' ? 10 : 15,
});

const draftTitle = (d: Pick<PackDraftSummary, 'title' | 'scope' | 'packId'>) => d.title || d.scope.voyageTitle || d.scope.countries.map(c => countryName(c.code)).join(', ') || d.packId;

// ---------------------------------------------------------------------------------------------------------------------
// Scope form (shared by New build and failed-draft edit)

interface CountryRow { code: string; timezone: string }

const scopeProblem = (rows: CountryRow[], voyageTitle: string) => {
    const filled = rows.filter(r => r.code);
    if (!filled.length) return 'Pick a country.';
    if (filled.some(r => !validZone(r.timezone))) return 'Each country needs its time zone.';
    if (new Set(filled.map(r => r.code)).size < filled.length) return 'A country is listed twice.';
    if (filled.length > 1 && !voyageTitle.trim()) return 'A pack across several countries needs its Wikivoyage region article.';
    return '';
};

const ScopeFields: React.FC<{
    rows: CountryRow[];
    voyageTitle: string;
    title: string;
    focus: PackFocus;
    includeTrails: boolean;
    natureRadiusKm: number;
    onRows: (updater: (r: CountryRow[]) => CountryRow[]) => void;
    onVoyageTitle: (v: string) => void;
    onTitle: (v: string) => void;
    onFocus: (f: PackFocus) => void;
    onIncludeTrails: (v: boolean) => void;
    onNatureRadiusKm: (v: number) => void;
}> = ({ rows, voyageTitle, title, focus, includeTrails, natureRadiusKm, onRows, onVoyageTitle, onTitle, onFocus, onIncludeTrails, onNatureRadiusKm }) => {
    const options = useMemo(countryOptions, []);
    const zones = useMemo(allZones, []);
    const setCountry = (i: number, code: string) => onRows(r => r.map((x, j) => (j === i ? { code, timezone: mainZone(code) } : x)));
    const setZone = (i: number, timezone: string) => onRows(r => r.map((x, j) => (j === i ? { ...x, timezone } : x)));

    return (
        <>
            <fieldset className="flex flex-col gap-3">
                <legend className="mb-1 text-sm font-medium text-rp-ink">Countries</legend>
                {rows.map((r, i) => {
                    const own = r.code ? zonesOf(r.code) : [];
                    return (
                        <div key={i} className="flex flex-wrap items-end gap-2">
                            <label className="flex min-w-[10rem] flex-1 flex-col gap-1 text-xs text-rp-muted">
                                Country
                                <select className={FIELD} value={r.code} onChange={e => setCountry(i, e.target.value)}>
                                    <option value="">Pick a country</option>
                                    {options.map(o => <option key={o.code} value={o.code}>{o.name}</option>)}
                                </select>
                            </label>
                            <label className="flex min-w-[10rem] flex-1 flex-col gap-1 text-xs text-rp-muted">
                                Time zone
                                <select className={FIELD} value={r.timezone} disabled={!r.code} onChange={e => setZone(i, e.target.value)}>
                                    <option value="">Pick its time zone</option>
                                    {(own.length ? own : zones).map(z => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
                                    {r.timezone && !(own.length ? own : zones).includes(r.timezone) ? <option value={r.timezone}>{r.timezone.replace(/_/g, ' ')}</option> : null}
                                </select>
                            </label>
                            {rows.length > 1 ? (
                                <button type="button" className={cn(BTN, 'bg-rp-inset px-3 text-rp-ink hover:bg-rp-line')} aria-label={`Remove ${r.code ? countryName(r.code) : 'this country'}`} onClick={() => onRows(x => x.filter((_, j) => j !== i))}><X size={16} aria-hidden /></button>
                            ) : null}
                        </div>
                    );
                })}
                {rows.length < 6 ? (
                    <button type="button" className={cn(BTN, 'self-start bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={() => onRows(r => [...r, { code: '', timezone: '' }])}><Plus size={16} aria-hidden /> Add a country</button>
                ) : null}
            </fieldset>
            <label className="flex flex-col gap-1 text-sm font-medium text-rp-ink">
                Wikivoyage article (for a region)
                <input className={FIELD} value={voyageTitle} maxLength={120} placeholder="e.g. Basque Country" onChange={e => onVoyageTitle(e.target.value)} />
                <span className="text-xs font-normal text-rp-muted">Leave empty for a whole country: its own Wikivoyage article is used. A region across several countries needs one.</span>
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-rp-ink">
                Title (optional)
                <input className={FIELD} value={title} maxLength={120} onChange={e => onTitle(e.target.value)} />
            </label>
            <fieldset className="flex flex-col gap-2.5 rounded-rp-inset bg-rp-inset/40 p-3">
                <legend className="px-1 text-xs font-medium text-rp-muted">Hiking &amp; nature options</legend>
                <label className="flex flex-col gap-1 text-xs font-medium text-rp-ink">
                    Pack focus
                    <select className={FIELD} value={focus} onChange={e => onFocus(e.target.value as PackFocus)}>
                        {(Object.keys(FOCUS_TEXT) as PackFocus[]).map(f => (
                            <option key={f} value={f}>{FOCUS_TEXT[f].label}</option>
                        ))}
                    </select>
                    <span className="text-xs font-normal text-rp-muted">{FOCUS_TEXT[focus].hint}</span>
                </label>
                <label className="flex min-h-10 items-center gap-2 text-xs text-rp-ink">
                    <input type="checkbox" className="size-4 accent-rp-ink" checked={includeTrails} onChange={e => onIncludeTrails(e.target.checked)} />
                    Include hiking trails &amp; nature parks (OpenStreetMap)
                </label>
                <label className="flex flex-col gap-1 text-xs text-rp-muted">
                    Outdoor discovery radius
                    <select className={FIELD} value={natureRadiusKm} onChange={e => onNatureRadiusKm(Number(e.target.value))}>
                        {[10, 15, 20, 25, 30].map(km => <option key={km} value={km}>{km} km around each destination</option>)}
                    </select>
                </label>
            </fieldset>
        </>
    );
};

const NewBuild: React.FC<{ onStarted: (d: PackDraftSummary) => void; onBack: () => void }> = ({ onStarted, onBack }) => {
    const [rows, setRows] = useState<CountryRow[]>([{ code: '', timezone: '' }]);
    const [voyageTitle, setVoyageTitle] = useState('');
    const [title, setTitle] = useState('');
    const [focus, setFocus] = useState<PackFocus>('balanced');
    const [includeTrails, setIncludeTrails] = useState(true);
    const [natureRadiusKm, setNatureRadiusKm] = useState(15);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const filled = rows.filter(r => r.code);
    const problem = scopeProblem(rows, voyageTitle);
    const changeFocus = (f: PackFocus) => {
        setFocus(f);
        const def = defaultOptionsForFocus(f);
        setIncludeTrails(def.includeTrails);
        setNatureRadiusKm(def.natureRadiusKm);
    };

    const start = async () => {
        if (problem) { setError(problem); return; }
        setBusy(true); setError('');
        try {
            const d = await studio.packDrafts.build({
                countries: filled,
                voyageTitle: voyageTitle.trim() || null,
                title: title.trim() || null,
                focus,
                includeTrails,
                natureRadiusKm,
            });
            onStarted(d);
        } catch (e) {
            setError(errorMessage(e, 'Could not start the build.'));
        } finally { setBusy(false); }
    };

    return (
        <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); void start(); }}>
            <button type="button" className={cn(BTN, 'self-start bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={onBack}><ArrowLeft size={16} aria-hidden /> Drafts</button>
            <p className="text-sm text-rp-ink">The server reads Wikivoyage, Wikidata, Wikimedia Commons, OpenStreetMap and Open-Meteo, picks destinations and places by written rules, and keeps a draft for you to review. Nothing is published until you do. A build takes a few minutes.</p>
            <ScopeFields
                rows={rows}
                voyageTitle={voyageTitle}
                title={title}
                focus={focus}
                includeTrails={includeTrails}
                natureRadiusKm={natureRadiusKm}
                onRows={setRows}
                onVoyageTitle={setVoyageTitle}
                onTitle={setTitle}
                onFocus={changeFocus}
                onIncludeTrails={setIncludeTrails}
                onNatureRadiusKm={setNatureRadiusKm}
            />
            {error ? <p role="alert" className="text-sm text-rp-rust">{error}</p> : null}
            <button type="submit" disabled={busy} className={cn(BTN, 'self-start bg-rp-ink text-rp-on-ink')}>{busy ? 'Starting…' : 'Build the draft'}</button>
        </form>
    );
};

// ---------------------------------------------------------------------------------------------------------------------
// Review

const RangeInputs: React.FC<{ label: string; unit: string; value: Triple; max: number; onChange: (v: Triple) => void }> = ({ label, unit, value, max, onChange }) => {
    const set = (i: number, n: number) => onChange(value.map((x, j) => (j === i ? n : x)) as Triple);
    return (
        <fieldset className="flex flex-wrap items-end gap-2">
            <legend className="mb-1 text-xs text-rp-muted">{label} ({unit})</legend>
            {(['Fewest', 'Usual', 'Most'] as const).map((l, i) => (
                <label key={l} className="flex flex-col gap-0.5 text-[11px] text-rp-muted">
                    {l}
                    <input type="number" min={0} max={max} className={SMALL} value={value[i]} onChange={e => set(i, Math.max(0, Math.min(max, Math.round(Number(e.target.value) || 0))))} />
                </label>
            ))}
        </fieldset>
    );
};

const RuleNote: React.FC<{ rules: Record<string, string>; score?: number | null }> = ({ rules, score }) => {
    const lines = Object.entries(rules).map(([k, v]) => `${k === 'pick' ? 'Picked' : k[0].toUpperCase() + k.slice(1)}: ${ruleText(v)}`);
    if (typeof score === 'number') lines.push(`Notability ${Math.round(score)}`);
    return lines.length ? <p className="text-xs text-rp-muted">{lines.join(' · ')}</p> : null;
};

const PlaceEditor: React.FC<{ p: ReviewPlace; original: ReviewPlace | null; onEdit: (field: string, value: unknown, original: unknown) => void; onRemoveAdded: () => void }> = ({ p, original, onEdit, onRemoveAdded }) => {
    const o = original || p;
    return (
        <li className={cn('flex flex-col gap-2 rounded-rp-inset bg-rp-surface/70 p-3', p.off && 'opacity-60')}>
            <div className="flex items-start justify-between gap-2">
                <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-rp-ink">
                    <input type="checkbox" className="size-4 accent-rp-ink" checked={!p.off} onChange={e => onEdit('off', !e.target.checked, false)} />
                    {p.name}
                    {p.added ? <span className="rounded-full bg-rp-inset px-2 py-0.5 text-[11px] text-rp-muted">Added</span> : null}
                    {p.edited ? <span className="rounded-full bg-rp-inset px-2 py-0.5 text-[11px] text-rp-muted">Edited</span> : null}
                </label>
                <span className="flex items-center gap-1">
                    {p.qid ? (
                        <a href={wikidataUrl(p.qid)} target="_blank" rel="noopener noreferrer" className={cn('text-xs text-rp-muted', LINK)}>{p.qid}<span className="sr-only"> on Wikidata (opens a new tab)</span></a>
                    ) : (
                        <span className="text-xs text-rp-muted">Wikivoyage</span>
                    )}
                    {p.added ? <button type="button" className={cn(BTN, 'min-h-9 px-2 text-rp-muted hover:text-rp-ink')} aria-label={`Remove ${p.name}`} onClick={onRemoveAdded}><Trash size={16} aria-hidden /></button> : null}
                </span>
            </div>
            {!p.off ? (
                <details>
                    <summary className="cursor-pointer py-1 text-xs text-rp-muted">Edit {p.name}</summary>
                    <div className="mt-2 flex flex-col gap-2">
                        <label className="flex flex-col gap-1 text-xs text-rp-muted">Name
                            <input className={FIELD} value={p.name} maxLength={200} onChange={e => onEdit('name', e.target.value, o.name)} />
                        </label>
                        <label className="flex flex-col gap-1 text-xs text-rp-muted">Summary
                            <textarea className={cn(FIELD, 'min-h-20 py-2')} value={p.summary} maxLength={600} onChange={e => onEdit('summary', e.target.value, o.summary)} />
                        </label>
                        <div className="flex flex-wrap gap-4">
                            <label className="flex flex-col gap-1 text-xs text-rp-muted">Priority
                                <select className={cn(FIELD, 'w-auto')} value={p.priority} onChange={e => onEdit('priority', e.target.value, o.priority)}>
                                    {PRIORITIES.map(x => <option key={x} value={x}>{PRIORITY_TEXT[x] || x}</option>)}
                                </select>
                            </label>
                            <RangeInputs label="Time there" unit="minutes" max={24 * 60} value={p.dur} onChange={v => onEdit('dur', v, o.dur)} />
                        </div>
                        {p.priority === 'hidden-gem' ? (
                            <label className="flex flex-col gap-1 text-xs text-rp-muted">Why it is a hidden gem (needed)
                                <input className={FIELD} value={p.gemReason} maxLength={400} onChange={e => onEdit('gemReason', e.target.value, o.gemReason)} />
                            </label>
                        ) : null}
                    </div>
                </details>
            ) : null}
            {p.summaryByRule ? <p className="text-xs text-rp-muted">Wikidata has no description: the summary is a placeholder. Rewrite it.</p> : <p className="line-clamp-2 text-xs text-rp-ink">{p.summary}</p>}
            <RuleNote rules={p.rules} score={p.score} />
        </li>
    );
};

const DestinationEditor: React.FC<{
    d: ReviewDestination; original: ReviewDestination | undefined;
    onDest: (field: string, value: unknown, original: unknown) => void;
    onPlace: (id: string, field: string, value: unknown, original: unknown) => void;
    onRemoveAdded: (id: string) => void;
}> = ({ d, original, onDest, onPlace, onRemoveAdded }) => {
    const o = original || d;
    const on = d.places.filter(p => !p.off).length;
    return (
        <article id={`pb-dest-${d.id}`} className={cn('flex scroll-mt-4 flex-col gap-2 rounded-rp-inset bg-rp-inset/60 p-4', d.off && 'opacity-70')}>
            <div className="flex items-start justify-between gap-3">
                <label className="flex min-h-11 items-center gap-2 text-base font-medium text-rp-ink">
                    <input type="checkbox" className="size-4 accent-rp-ink" checked={!d.off} onChange={e => onDest('off', !e.target.checked, false)} />
                    {d.name}
                </label>
                <a href={wikidataUrl(d.qid)} target="_blank" rel="noopener noreferrer" className={cn('shrink-0 text-xs text-rp-muted', LINK)}>{d.qid}<span className="sr-only"> on Wikidata (opens a new tab)</span></a>
            </div>
            <p className="rp-tabular text-xs text-rp-muted">
                {countryName(d.countryCode)} · {d.kind === 'daytrip' ? 'Day trip' : d.kind === 'both' ? 'Base or day trip' : 'Base'} · {d.nights[1]} night{d.nights[1] === 1 ? '' : 's'} · {on} of {d.places.length} places{d.edited ? ' · Edited' : ''}
            </p>
            <RuleNote rules={d.rules} />
            {!d.off ? (
                <>
                    <details>
                        <summary className="cursor-pointer py-1 text-xs text-rp-muted">Edit {d.name}</summary>
                        <div className="mt-2 flex flex-col gap-2">
                            <label className="flex flex-col gap-1 text-xs text-rp-muted">Name
                                <input className={FIELD} value={d.name} maxLength={200} onChange={e => onDest('name', e.target.value, o.name)} />
                            </label>
                            <label className="flex flex-col gap-1 text-xs text-rp-muted">Summary
                                <textarea className={cn(FIELD, 'min-h-20 py-2')} value={d.summary} maxLength={600} onChange={e => onDest('summary', e.target.value, o.summary)} />
                            </label>
                            <RangeInputs label="Stay" unit="nights" max={30} value={d.nights} onChange={v => onDest('nights', v, o.nights)} />
                        </div>
                    </details>
                    {d.summaryByRule ? <p className="text-xs text-rp-muted">Wikidata has no description: the summary is a placeholder. Rewrite it.</p> : <p className="text-sm text-rp-ink">{d.summary}</p>}
                    <ul className="flex flex-col gap-2" aria-label={`Places in ${d.name}`}>
                        {d.places.map(p => (
                            <PlaceEditor key={p.id} p={p} original={o.places.find(x => x.id === p.id) || null} onEdit={(f, v, ov) => onPlace(p.id, f, v, ov)} onRemoveAdded={() => onRemoveAdded(p.id)} />
                        ))}
                    </ul>
                </>
            ) : <p className="text-xs text-rp-muted">Switched off: it and its places stay out of the pack.</p>}
        </article>
    );
};

const emptySeason = (): Omit<SeasonEdit, 'id'> => ({ kind: 'event', label: '', dest: [], start: '', end: '', sourceName: '', sourceUrl: '' });

const SeasonsEditor: React.FC<{ seasons: SeasonEdit[]; destinations: ReviewDestination[]; onChange: (s: SeasonEdit[]) => void }> = ({ seasons, destinations, onChange }) => {
    const [form, setForm] = useState(emptySeason);
    const [error, setError] = useState('');
    const names = new Map(destinations.map(d => [d.id, d.name]));
    const add = () => {
        const s: SeasonEdit = { id: seasonId(form.label, seasons.map(x => x.id)), ...form, label: form.label.trim(), sourceName: form.sourceName.trim(), sourceUrl: form.sourceUrl.trim(), ...(form.note?.trim() ? { note: form.note.trim() } : {}) };
        if (!s.note) delete s.note;
        const problem = editsProblem({ seasons: [s] });
        if (problem) { setError(problem.replace(/^seasons(\.[a-z0-9-]+)?:?\s*/, '')); return; }
        onChange([...seasons, s]);
        setForm(emptySeason()); setError('');
    };
    return (
        <section className="flex flex-col gap-3" aria-labelledby="pb-seasons">
            <h3 id="pb-seasons" className="text-base font-medium text-rp-ink">Seasons and events</h3>
            <p className="text-xs text-rp-muted">The rules add no seasons: dates of blossoms, festivals or open seasons are only in the pack when you add them with the page that says so.</p>
            {seasons.length ? (
                <ul className="flex flex-col gap-2">
                    {seasons.map(s => (
                        <li key={s.id} className="flex items-start justify-between gap-2 rounded-rp-inset bg-rp-inset/60 p-3 text-sm text-rp-ink">
                            <span>
                                {s.label} · {s.start} to {s.end} · {s.dest.map(id => names.get(id) || id).join(', ')}
                                <br /><a href={s.sourceUrl} target="_blank" rel="noopener noreferrer" className={cn('text-xs text-rp-muted', LINK)}>{s.sourceName}</a>
                            </span>
                            <button type="button" className={cn(BTN, 'min-h-9 px-2 text-rp-muted hover:text-rp-ink')} aria-label={`Remove ${s.label}`} onClick={() => onChange(seasons.filter(x => x.id !== s.id))}><Trash size={16} aria-hidden /></button>
                        </li>
                    ))}
                </ul>
            ) : null}
            <details className="rounded-rp-inset bg-rp-inset/40 p-3">
                <summary className="cursor-pointer text-sm text-rp-ink">Add a season</summary>
                <div className="mt-3 flex flex-col gap-2">
                    <label className="flex flex-col gap-1 text-xs text-rp-muted">What
                        <input className={FIELD} value={form.label} maxLength={120} placeholder="e.g. Cherry blossom" onChange={e => setForm(f => ({ ...f, label: e.target.value }))} />
                    </label>
                    <label className="flex flex-col gap-1 text-xs text-rp-muted">Kind
                        <select className={FIELD} value={form.kind} onChange={e => setForm(f => ({ ...f, kind: e.target.value as SeasonEdit['kind'] }))}>
                            {SEASON_KINDS.map(k => <option key={k} value={k}>{KIND_TEXT[k] || k}</option>)}
                        </select>
                    </label>
                    <div className="flex flex-wrap gap-2">
                        <label className="flex flex-col gap-1 text-xs text-rp-muted">From (MM-DD)
                            <input className={cn(FIELD, 'w-28')} value={form.start} placeholder="03-25" maxLength={5} onChange={e => setForm(f => ({ ...f, start: e.target.value.trim() }))} />
                        </label>
                        <label className="flex flex-col gap-1 text-xs text-rp-muted">To (MM-DD)
                            <input className={cn(FIELD, 'w-28')} value={form.end} placeholder="04-10" maxLength={5} onChange={e => setForm(f => ({ ...f, end: e.target.value.trim() }))} />
                        </label>
                    </div>
                    <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
                        <legend className="mb-1 text-xs text-rp-muted">Where</legend>
                        {destinations.filter(d => !d.off).map(d => (
                            <label key={d.id} className="flex min-h-11 items-center gap-2 text-sm text-rp-ink">
                                <input type="checkbox" className="size-4 accent-rp-ink" checked={form.dest.includes(d.id)} onChange={e => setForm(f => ({ ...f, dest: e.target.checked ? [...f.dest, d.id] : f.dest.filter(x => x !== d.id) }))} />
                                {d.name}
                            </label>
                        ))}
                    </fieldset>
                    <label className="flex flex-col gap-1 text-xs text-rp-muted">Source name
                        <input className={FIELD} value={form.sourceName} maxLength={200} placeholder="e.g. City tourism office" onChange={e => setForm(f => ({ ...f, sourceName: e.target.value }))} />
                    </label>
                    <label className="flex flex-col gap-1 text-xs text-rp-muted">Source link
                        <input className={FIELD} type="url" value={form.sourceUrl} placeholder="https://" onChange={e => setForm(f => ({ ...f, sourceUrl: e.target.value }))} />
                    </label>
                    <label className="flex flex-col gap-1 text-xs text-rp-muted">Note (optional)
                        <input className={FIELD} value={form.note || ''} maxLength={400} onChange={e => setForm(f => ({ ...f, note: e.target.value }))} />
                    </label>
                    {error ? <p role="alert" className="text-sm text-rp-rust">{error}</p> : null}
                    <button type="button" className={cn(BTN, 'self-start bg-rp-surface text-rp-ink hover:bg-rp-line')} onClick={add}><Plus size={16} aria-hidden /> Add the season</button>
                </div>
            </details>
        </section>
    );
};

const Review: React.FC<{ id: string; onBack: () => void; onPublished: () => void }> = ({ id, onBack, onPublished }) => {
    const [draft, setDraft] = useState<PackDraftDetail | null>(null);
    const [edits, setEdits] = useState<DraftEdits>({});
    const [title, setTitle] = useState('');
    const [dirty, setDirty] = useState(false);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [addQid, setAddQid] = useState('');
    const [addDest, setAddDest] = useState('');
    const [searchResults, setSearchResults] = useState<WikidataSearchResult[]>([]);
    const [searching, setSearching] = useState(false);
    const [scopeRows, setScopeRows] = useState<CountryRow[]>([]);
    const [scopeVoyage, setScopeVoyage] = useState('');
    const [scopeTitle, setScopeTitle] = useState('');
    const [scopeFocus, setScopeFocus] = useState<PackFocus>('balanced');
    const [scopeTrails, setScopeTrails] = useState(true);
    const [scopeRadius, setScopeRadius] = useState(15);
    const [scopeErr, setScopeErr] = useState('');
    const dirtyRef = useRef(false);
    dirtyRef.current = dirty;

    const take = useCallback((d: PackDraftDetail, keepEdits = false) => {
        setDraft(d);
        if (!keepEdits) {
            setEdits(d.edits || {});
            setTitle(d.title || '');
            setScopeRows(d.scope.countries.length ? d.scope.countries.map(c => ({ code: c.code, timezone: c.timezone })) : [{ code: '', timezone: '' }]);
            setScopeVoyage(d.scope.voyageTitle || '');
            setScopeTitle(d.title || d.scope.title || '');
            const f: PackFocus = d.scope.focus || 'balanced';
            const def = defaultOptionsForFocus(f);
            setScopeFocus(f);
            setScopeTrails(d.scope.includeTrails ?? def.includeTrails);
            setScopeRadius(d.scope.natureRadiusKm ?? def.natureRadiusKm);
            setScopeErr('');
            setDirty(false);
        }
    }, []);

    const load = useCallback(async () => {
        try { const d = await studio.packDrafts.get(id); take(d, dirtyRef.current); setError(''); } catch (e) { setError(errorMessage(e, 'Could not read the draft.')); }
    }, [id, take]);
    useEffect(() => { void load(); }, [load]);
    // While the server builds, read the progress every two seconds.
    useEffect(() => {
        if (draft?.status !== 'building') return;
        const t = setInterval(() => void load(), 2000);
        return () => clearInterval(t);
    }, [draft?.status, load]);

    const original = useMemo(() => (draft ? reviewModel(draft, {}) : []), [draft]);
    const model = useMemo(() => (draft ? reviewModel(draft, edits) : []), [draft, edits]);
    const counts = reviewCounts(model);
    const outs = useMemo(() => leftOut(draft?.gathered?.report), [draft]);
    const change = (next: DraftEdits) => { setEdits(next); setDirty(true); };
    // The map shows what the saved draft publishes: its destinations, sized by places, and its day-trip links.
    const map = useMemo(() => {
        const dests = draft?.pack?.destinations || [];
        const per = new Map<string, number>();
        for (const p of draft?.pack?.places || []) per.set(p.destinationId, (per.get(p.destinationId) || 0) + 1);
        const points: StudioMapPoint[] = dests.filter(d => typeof d.lat === 'number' && typeof d.lon === 'number')
            .map(d => ({ id: d.id, name: d.name, lat: d.lat as number, lon: d.lon as number, tone: 'draft', weight: per.get(d.id) || 1 }));
        const links = dests.flatMap(d => (d.dayTripFrom || []).map(from => ({ from, to: d.id })));
        return { points, links };
    }, [draft]);

    const act = async (name: string, task: () => Promise<void>) => {
        setBusy(name);
        try { await task(); } catch (e) { toast.error(errorMessage(e, 'That did not work.')); } finally { setBusy(null); }
    };
    const save = async () => {
        const problem = editsProblem(edits);
        if (problem) { toast.error(problem); return false; }
        take(await studio.packDrafts.save(id, { edits, ...(title.trim() && title.trim() !== (draft?.title || '') ? { title: title.trim() } : {}) }));
        return true;
    };
    const publish = () => act('publish', async () => {
        if (dirty && !(await save())) return;
        const r = await studio.packDrafts.publish(id);
        toast.success(`Published version ${r.version}`);
        onPublished();
        await load();
    });
    const addPlace = (overrideQid?: string) => act('add', async () => {
        const qid = (overrideQid ?? addQid).trim().toUpperCase();
        const dest = addDest || model.find(d => !d.off)?.id || '';
        if (!/^Q[1-9]\d*$/.test(qid)) { toast.error('Pick a search result or enter a Wikidata id like Q12345.'); return; }
        if (dirty && !(await save())) return;
        take(await studio.packDrafts.addPlace(id, qid, dest));
        setAddQid('');
        setSearchResults([]);
        toast.success('Place added');
    });
    const searchPlaces = async () => {
        const q = addQid.trim();
        if (/^Q[1-9]\d*$/i.test(q)) { void addPlace(q); return; }
        if (q.length < 2) { toast.error('Type a place name or Wikidata id (Q…).'); return; }
        setSearching(true);
        try {
            const res = await studio.packDrafts.searchPlace(q);
            setSearchResults(res);
            if (!res.length) toast.error('No matching place found on Wikidata.');
        } catch (e) { toast.error(errorMessage(e, 'Could not search Wikidata.')); }
        finally { setSearching(false); }
    };
    const saveAndRetryScope = () => act('rebuild', async () => {
        const problem = scopeProblem(scopeRows, scopeVoyage);
        if (problem) { setScopeErr(problem); return; }
        setScopeErr('');
        const filled = scopeRows.filter(r => r.code);
        await studio.packDrafts.save(id, {
            scope: { countries: filled, voyageTitle: scopeVoyage.trim() || null, title: scopeTitle.trim() || null, focus: scopeFocus, includeTrails: scopeTrails, natureRadiusKm: scopeRadius },
        });
        await studio.packDrafts.rebuild(id, { fresh: true });
        await load();
    });

    if (!draft) return <p className="text-sm text-rp-muted">{error || 'Loading…'}</p>;
    const building = draft.status === 'building';
    const step = draft.progress;

    return (
        <div className="flex flex-col gap-4">
            <button type="button" className={cn(BTN, 'self-start bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={onBack}><ArrowLeft size={16} aria-hidden /> Drafts</button>
            <div className="flex flex-col gap-1">
                <p className="text-sm text-rp-muted">{STATUS_TEXT[draft.status]} · pack id {draft.packId}{draft.scope.focus && draft.scope.focus !== 'balanced' ? ` · ${FOCUS_TEXT[draft.scope.focus].label}` : ''}{draft.builtAt ? ` · built ${formatDate(draft.builtAt)}` : ''}{draft.published ? ` · version ${draft.published.version} published ${formatDate(draft.published.at)}` : ''}</p>
                {!building && draft.gathered ? <p className="rp-tabular text-sm text-rp-ink">{counts.destinations} destinations and {counts.places} places will be published.</p> : null}
            </div>

            {building ? (
                <div className="flex flex-col gap-2 rounded-rp-inset bg-rp-inset/60 p-4" role="status" aria-live="polite">
                    <p className="text-sm text-rp-ink">{step ? STEP_TEXT[step.step] || step.step : 'Starting'}{step && step.total > 1 ? ` (${step.done} of ${step.total})` : ''}…</p>
                    <div className="h-1.5 overflow-hidden rounded-full bg-rp-line" aria-hidden>
                        <div className="h-full bg-rp-ink transition-[width]" style={{ width: `${Math.round(((Object.keys(STEP_TEXT).indexOf(step?.step || 'countries') + (step && step.total ? step.done / step.total : 0)) / Object.keys(STEP_TEXT).length) * 100)}%` }} />
                    </div>
                    <p className="text-xs text-rp-muted">The sources are read slowly on purpose, to stay within their limits. You can close this and come back.</p>
                    <button type="button" disabled={busy !== null} className={cn(BTN, 'self-start bg-rp-surface text-rp-ink hover:bg-rp-line')} onClick={() => void act('cancel', async () => { await studio.packDrafts.cancel(id); await load(); })}><X size={16} aria-hidden /> Cancel the build</button>
                </div>
            ) : null}

            {draft.error ? <p className="flex items-start gap-1.5 text-sm text-rp-rust"><WarningCircle size={16} className="mt-0.5 shrink-0" aria-hidden />{draft.error}</p> : null}
            {draft.warnings.length || draft.climateMissing.length ? (
                <details className="rounded-rp-inset bg-rp-inset/40 p-3 text-sm text-rp-ink">
                    <summary className="cursor-pointer">Notes from the build ({draft.warnings.length + (draft.climateMissing.length ? 1 : 0)})</summary>
                    <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-xs">
                        {draft.warnings.map((w, i) => <li key={i}>{w}</li>)}
                        {draft.climateMissing.length ? <li>No climate yet for {draft.climateMissing.length} destination{draft.climateMissing.length === 1 ? '' : 's'} (Open-Meteo limit). Rebuild later to fill it in; what was read is kept.</li> : null}
                    </ul>
                </details>
            ) : null}
            {draft.changes && !building ? (
                <p className="text-xs text-rp-muted">Since the last build: {draft.changes.destinationsAdded.length} destinations and {draft.changes.placesAdded.length} places new, {draft.changes.destinationsRemoved.length} and {draft.changes.placesRemoved.length} gone, opening hours changed for {draft.changes.hoursChanged.length}. Your edits are kept.</p>
            ) : null}

            {draft.gathered && !building ? (
                <>
                    <label className="flex flex-col gap-1 text-sm font-medium text-rp-ink">
                        Title
                        <input className={FIELD} value={title} maxLength={120} onChange={e => { setTitle(e.target.value); setDirty(true); }} />
                    </label>
                    {map.points.length ? (
                        <StudioMap points={map.points} links={map.links} label="Map of the draft's destinations and day trips" className="h-[220px] sm:h-[280px]"
                            onSelect={pid => document.getElementById(`pb-dest-${pid}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />
                    ) : null}
                    <section className="flex flex-col gap-3" aria-labelledby="pb-dests">
                        <h3 id="pb-dests" className="text-base font-medium text-rp-ink">Destinations and places</h3>
                        {model.map(d => (
                            <DestinationEditor
                                key={d.id} d={d} original={original.find(x => x.id === d.id)}
                                onDest={(f, v, o) => change(setEdit(edits, 'destinations', d.id, f as never, v, o))}
                                onPlace={(pid, f, v, o) => change(setEdit(edits, 'places', pid, f as never, v, o))}
                                onRemoveAdded={pid => change(removeAdded(edits, pid))}
                            />
                        ))}
                    </section>
                    <section className="flex flex-col gap-2 rounded-rp-inset bg-rp-inset/40 p-3" aria-labelledby="pb-add">
                        <h3 id="pb-add" className="text-sm font-medium text-rp-ink">Add a place the rules missed</h3>
                        <div className="flex flex-wrap items-end gap-2">
                            <label className="flex min-w-[11rem] flex-1 flex-col gap-1 text-xs text-rp-muted">Place name or Wikidata id
                                <input className={FIELD} value={addQid} placeholder="e.g. Guggenheim Museum or Q12345" onChange={e => { setAddQid(e.target.value); if (searchResults.length) setSearchResults([]); }}
                                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void (/^Q[1-9]\d*$/i.test(addQid.trim()) ? addPlace() : searchPlaces()); } }} />
                            </label>
                            <label className="flex min-w-[9rem] flex-1 flex-col gap-1 text-xs text-rp-muted">In
                                <select className={FIELD} value={addDest || model.find(d => !d.off)?.id || ''} onChange={e => setAddDest(e.target.value)}>
                                    {model.filter(d => !d.off).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                                </select>
                            </label>
                            {/^Q[1-9]\d*$/i.test(addQid.trim()) ? (
                                <button type="button" disabled={busy !== null} className={cn(BTN, 'bg-rp-surface text-rp-ink hover:bg-rp-line')} onClick={() => void addPlace()}><Plus size={16} aria-hidden /> {busy === 'add' ? 'Adding…' : 'Add'}</button>
                            ) : (
                                <button type="button" disabled={busy !== null || searching || addQid.trim().length < 2} className={cn(BTN, 'bg-rp-surface text-rp-ink hover:bg-rp-line')} onClick={() => void searchPlaces()}>{searching ? 'Searching…' : 'Search'}</button>
                            )}
                        </div>
                        {searchResults.length ? (
                            <ul className="flex flex-col gap-1.5" aria-label="Matching places on Wikidata">
                                {searchResults.map(r => (
                                    <li key={r.qid} className="flex items-center justify-between gap-2 rounded-rp-inset bg-rp-surface/80 px-3 py-2 text-xs">
                                        <span className="min-w-0">
                                            <span className="font-medium text-rp-ink">{r.label}</span> <span className="text-rp-muted">({r.qid})</span>
                                            {r.description ? <span className="block truncate text-rp-muted">{r.description}</span> : null}
                                        </span>
                                        <button type="button" disabled={busy !== null} className={cn(BTN, 'min-h-8 shrink-0 bg-rp-inset px-3 text-xs text-rp-ink hover:bg-rp-line')} onClick={() => void addPlace(r.qid)}><Plus size={14} aria-hidden /> Add</button>
                                    </li>
                                ))}
                            </ul>
                        ) : null}
                        <p className="text-xs text-rp-muted">Search Wikidata by name or enter a Q-id. Its name, description, location and photo are read now.</p>
                    </section>
                    <SeasonsEditor seasons={edits.seasons || []} destinations={model} onChange={s => change({ ...edits, seasons: s.length ? s : undefined })} />
                    {outs.length ? (
                        <section className="flex flex-col gap-2" aria-labelledby="pb-out">
                            <h3 id="pb-out" className="text-base font-medium text-rp-ink">Left out by the rules</h3>
                            {outs.map(g => (
                                <details key={g.rule} className="rounded-rp-inset bg-rp-inset/40 p-3 text-sm text-rp-ink">
                                    <summary className="cursor-pointer">{g.text} ({g.lines.length})</summary>
                                    <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                                        {g.lines.slice(0, 80).map((l, i) => (
                                            <li key={`${l.qid || l.title}-${i}`}>{l.qid ? <a href={wikidataUrl(l.qid)} target="_blank" rel="noopener noreferrer" className={LINK}>{l.title || l.qid}</a> : l.title}</li>
                                        ))}
                                        {g.lines.length > 80 ? <li className="text-rp-muted">and {g.lines.length - 80} more</li> : null}
                                    </ul>
                                </details>
                            ))}
                        </section>
                    ) : null}
                    {draft.check && !dirty ? (
                        draft.check.ok
                            ? <p className="flex items-center gap-1.5 text-sm text-rp-green"><Check size={16} aria-hidden /> The draft makes a valid pack{draft.check.warnings.length ? ` (${draft.check.warnings.length} note${draft.check.warnings.length === 1 ? '' : 's'})` : ''}.</p>
                            : (
                                <div className="text-sm text-rp-rust" role="alert">
                                    <p>The draft does not make a valid pack yet:</p>
                                    <ul className="list-disc pl-5 text-xs">{draft.check.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
                                </div>
                            )
                    ) : null}
                    <div className="sticky -bottom-6 -mx-1 flex flex-wrap gap-2 border-t border-rp-line bg-rp-surface px-1 pt-3 pb-6">
                        <button type="button" disabled={busy !== null || !dirty} className={cn(BTN, 'bg-rp-surface text-rp-ink ring-1 ring-rp-line hover:bg-rp-line')} onClick={() => void act('save', async () => { if (await save()) toast.success('Edits saved'); })}>{busy === 'save' ? 'Saving…' : dirty ? 'Save edits' : 'Saved'}</button>
                        <button type="button" disabled={busy !== null || !counts.places} className={cn(BTN, 'bg-rp-ink text-rp-on-ink')} onClick={() => void publish()}>{busy === 'publish' ? 'Publishing…' : draft.published ? 'Publish again' : 'Publish the pack'}</button>
                        {draft.aiAvailable ? (
                            <button type="button" disabled={busy !== null} className={cn(BTN, 'bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={() => void act('ai', async () => {
                                if (dirty && !(await save())) return;
                                const next = await studio.packDrafts.aiEnrich(id);
                                take(next);
                                const total = (next.aiUpdated?.destinations || 0) + (next.aiUpdated?.places || 0);
                                toast.success(total ? `Polished ${total} summaries` : 'All summaries already look custom.');
                            })}><Sparkle size={16} aria-hidden /> {busy === 'ai' ? 'Polishing…' : 'Polish summaries (Gemini)'}</button>
                        ) : null}
                        <button type="button" disabled={busy !== null || dirty} title={dirty ? 'Save your edits first' : undefined} className={cn(BTN, 'bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={() => void act('rebuild', async () => { await studio.packDrafts.rebuild(id); await load(); })}><ArrowsClockwise size={16} aria-hidden /> Rebuild from the sources</button>
                    </div>
                </>
            ) : null}
            {!building && !draft.gathered && draft.status !== 'building' ? (
                <form className="flex flex-col gap-3 rounded-rp-inset bg-rp-inset/40 p-4" onSubmit={e => { e.preventDefault(); void saveAndRetryScope(); }}>
                    <h3 className="text-sm font-medium text-rp-ink">Edit scope and try again</h3>
                    <ScopeFields
                        rows={scopeRows}
                        voyageTitle={scopeVoyage}
                        title={scopeTitle}
                        focus={scopeFocus}
                        includeTrails={scopeTrails}
                        natureRadiusKm={scopeRadius}
                        onRows={setScopeRows}
                        onVoyageTitle={setScopeVoyage}
                        onTitle={setScopeTitle}
                        onFocus={f => {
                            setScopeFocus(f);
                            const def = defaultOptionsForFocus(f);
                            setScopeTrails(def.includeTrails);
                            setScopeRadius(def.natureRadiusKm);
                        }}
                        onIncludeTrails={setScopeTrails}
                        onNatureRadiusKm={setScopeRadius}
                    />
                    {scopeErr ? <p role="alert" className="text-sm text-rp-rust">{scopeErr}</p> : null}
                    <div className="flex flex-wrap gap-2">
                        <button type="button" disabled={busy !== null} className={cn(BTN, 'bg-rp-ink text-rp-on-ink')} onClick={() => void act('rebuild', async () => { await studio.packDrafts.rebuild(id); await load(); })}><ArrowsClockwise size={16} aria-hidden /> Resume / Retry</button>
                        <button type="submit" disabled={busy !== null} className={cn(BTN, 'bg-rp-surface text-rp-ink ring-1 ring-rp-line hover:bg-rp-line')}><ArrowsClockwise size={16} aria-hidden /> Save scope &amp; build fresh</button>
                    </div>
                </form>
            ) : null}
        </div>
    );
};

// ---------------------------------------------------------------------------------------------------------------------
// The sheet: drafts list, new build, review.

type View = { kind: 'list' } | { kind: 'new' } | { kind: 'review'; id: string };

export const PackBuilderSheet: React.FC<{ open: boolean; onClose: () => void; onChanged?: () => void }> = ({ open, onClose, onChanged }) => {
    const [view, setView] = useState<View>({ kind: 'list' });
    const [drafts, setDrafts] = useState<PackDraftSummary[] | null>(null);
    const [error, setError] = useState('');

    const load = useCallback(async () => {
        try { setDrafts(await studio.packDrafts.list()); setError(''); } catch (e) { setError(errorMessage(e, 'Could not read the drafts.')); }
    }, []);
    useEffect(() => { if (open && view.kind === 'list') void load(); }, [open, view.kind, load]);
    useEffect(() => {
        if (view.kind !== 'list' || !drafts?.some(d => d.status === 'building')) return;
        const t = setInterval(() => void load(), 3000);
        return () => clearInterval(t);
    }, [view.kind, drafts, load]);

    const remove = async (d: PackDraftSummary) => {
        try { await studio.packDrafts.remove(d.id); toast.success('Draft deleted'); } catch (e) { toast.error(errorMessage(e, 'Could not delete the draft.')); }
        void load();
    };

    const subtitle = view.kind === 'new' ? 'From Wikivoyage, Wikidata, OpenStreetMap and Open-Meteo' : view.kind === 'review' ? 'Review what the rules picked, edit, then publish' : 'Drafts are seen only by admins until published';
    const current = view.kind === 'review' ? drafts?.find(d => d.id === view.id) : null;

    return (
        <RpSheet open={open} onClose={onClose} title={view.kind === 'review' ? (current ? draftTitle(current) : 'Pack draft') : 'Build a pack'} subtitle={subtitle} width={view.kind === 'review' ? 600 : 460}>
            {view.kind === 'new' ? <NewBuild onBack={() => setView({ kind: 'list' })} onStarted={d => setView({ kind: 'review', id: d.id })} /> : null}
            {view.kind === 'review' ? <Review id={view.id} onBack={() => setView({ kind: 'list' })} onPublished={() => onChanged?.()} /> : null}
            {view.kind === 'list' ? (
                <div className="flex flex-col gap-3">
                    <button type="button" className={cn(BTN, 'self-start bg-rp-ink text-rp-on-ink')} onClick={() => setView({ kind: 'new' })}><Plus size={16} aria-hidden /> New pack</button>
                    {error ? <p className="text-sm text-rp-rust">{error}</p> : null}
                    {drafts === null && !error ? <p className="text-sm text-rp-muted">Loading…</p> : null}
                    {drafts?.length === 0 ? <p className="text-sm text-rp-muted">No drafts yet. Pick a country or region to build one.</p> : null}
                    {drafts?.map(d => (
                        <article key={d.id} className="flex flex-col gap-2 rounded-rp-inset bg-rp-inset/60 p-4">
                            <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                    <h3 className="text-base font-medium text-rp-ink">{draftTitle(d)}</h3>
                                    <p className="rp-tabular text-xs text-rp-muted">
                                        {d.scope.countries.map(c => countryName(c.code)).join(', ')}
                                        {d.scope.focus && d.scope.focus !== 'balanced' ? ` · ${FOCUS_TEXT[d.scope.focus].label}` : ''}
                                        {d.counts ? ` · ${d.counts.destinations} destinations · ${d.counts.places} places` : ''}
                                        {d.published ? ` · version ${d.published.version} published` : ''}
                                    </p>
                                </div>
                                <span className={cn('shrink-0 rounded-full px-2.5 py-1 text-xs font-medium',
                                    d.status === 'ready' ? 'bg-rp-green text-rp-paper' : d.status === 'failed' ? 'bg-rp-rust text-rp-paper' : 'bg-rp-surface text-rp-muted')}>
                                    {d.status === 'building' && d.progress ? STEP_TEXT[d.progress.step] || STATUS_TEXT.building : STATUS_TEXT[d.status]}
                                </span>
                            </div>
                            {d.error ? <p className="flex items-start gap-1.5 text-sm text-rp-rust"><WarningCircle size={16} className="mt-0.5 shrink-0" aria-hidden />{d.error}</p> : null}
                            <div className="flex flex-wrap gap-2">
                                <button type="button" className={cn(BTN, 'bg-rp-surface text-rp-ink hover:bg-rp-line')} aria-label={`Open ${draftTitle(d)}`} onClick={() => setView({ kind: 'review', id: d.id })}><ArrowSquareOut size={16} aria-hidden /> Open</button>
                                {(d.status === 'failed' || d.status === 'cancelled') ? (
                                    <button type="button" className={cn(BTN, 'bg-rp-ink text-rp-on-ink')} aria-label={`Retry ${draftTitle(d)}`} onClick={async () => {
                                        try { await studio.packDrafts.rebuild(d.id); setView({ kind: 'review', id: d.id }); } catch (e) { toast.error(errorMessage(e, 'Could not retry the build.')); }
                                    }}><ArrowsClockwise size={16} aria-hidden /> Retry</button>
                                ) : null}
                                <button type="button" className={cn(BTN, 'bg-rp-surface text-rp-ink hover:bg-rp-line')} aria-label={`Delete the ${draftTitle(d)} draft`} onClick={() => void remove(d)}><Trash size={16} aria-hidden /> Delete draft</button>
                            </div>
                        </article>
                    ))}
                    <p className="text-xs text-rp-muted">Deleting a draft keeps a pack already published from it.</p>
                </div>
            ) : null}
        </RpSheet>
    );
};

export default PackBuilderSheet;
