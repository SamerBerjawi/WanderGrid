import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { PlacesData } from '../../../hooks/usePlaces';
import { places as api } from '../../../services/places';
import { readCaptureFile, searchHits } from '../../../services/placeCapture';
import { errorMessage, toast } from '../../../services/toast';
import { withPlace } from '../../../backend_files/places/collectionCore.mjs';
import {
    defaultChoice, enrichRows, matchRows, rowStatus, rowsFromText, saveRows, withHit,
    type CaptureChoice, type CaptureRow,
} from '../../../utils/placeCapture';
import { RpEmpty, RpSection, RpSheet, RpToggle } from '../ui';
import { RP_FIELD, RpField } from '../fields';
import { ArrowCounterClockwise, BookmarkSimple, Check, CheckCircle, Copy, FileText, LinkSimple, List, MapPin, Question, UploadSimple, Warning } from '../../ui/hugeicons';
import { VERDICT_LABEL, whereOf } from './placeUi';
import { cn } from '../../../utils/cn';

const PILL = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50';
const CHOICE = (on: boolean) => cn(PILL, 'text-left', on ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-inset text-rp-ink hover:bg-rp-line');
const FILE_TYPES = '.csv,.tsv,.kml,.kmz,.txt,text/csv,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz';

type Mode = 'paste' | 'file';

/** What opened the sheet with something already in it (the share target, WG-05c). */
export interface CaptureSeed { text: string }

/**
 * Add places (WG-05): paste a map link, coordinates, Plus Codes or a list of names, or pick a CSV, KML or KMZ file;
 * review each row (what it is, whether it is already saved), then save. Nothing is written before "Save"; a row that
 * fails stays listed with its error and can be saved again, and importing the same list twice adds nothing.
 */
export const CaptureSheet: React.FC<{ open: boolean; onClose: () => void; data: PlacesData; seed?: CaptureSeed | null }> = ({ open, onClose, data, seed }) => {
    const [mode, setMode] = useState<Mode>('paste');
    const [text, setText] = useState('');
    const [rows, setRows] = useState<CaptureRow[] | null>(null);
    const [choices, setChoices] = useState<Map<string, CaptureChoice>>(new Map());
    // The pre-chosen action decides a row's group, so rows don't jump between groups while the member chooses.
    const [defaults, setDefaults] = useState<Map<string, CaptureChoice>>(new Map());
    const [file, setFile] = useState<{ name: string; skipped: number; error?: string } | null>(null);
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
    const [busy, setBusy] = useState<'reading' | 'saving' | null>(null);
    const [target, setTarget] = useState<string>('');
    const [newCollection, setNewCollection] = useState('');
    const [keepAll, setKeepAll] = useState(true);
    const abort = useRef<AbortController | null>(null);
    const fileInput = useRef<HTMLInputElement>(null);

    const reset = () => {
        abort.current?.abort();
        setRows(null); setChoices(new Map()); setDefaults(new Map()); setFile(null); setProgress(null); setBusy(null);
    };
    useEffect(() => {
        if (!open) { reset(); seeded.current = null; return; }
        setMode('paste'); setTarget(''); setNewCollection(''); setKeepAll(true);
        setText(seed?.text || '');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, seed]);
    // Shared text is read at once, but only after the saved places have loaded, so matching sees them.
    const seeded = useRef<CaptureSeed | null>(null);
    useEffect(() => {
        if (!open || !seed?.text || !data.loaded || data.loading || seeded.current === seed) return;
        seeded.current = seed;
        void review(rowsFromText(seed.text), null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, seed, data.loaded, data.loading]);
    useEffect(() => () => abort.current?.abort(), []);

    /** Looks up what needs the network, matches against saved places and pre-chooses. */
    const review = async (start: CaptureRow[], source: { name: string; skipped: number; error?: string } | null) => {
        abort.current?.abort();
        const controller = new AbortController();
        abort.current = controller;
        setFile(source);
        setRows(start);
        setBusy('reading');
        setProgress({ done: 0, total: start.length });
        try {
            const enriched = await enrichRows(start, {
                resolveLink: url => api.resolveLink(url),
                search: searchHits,
                onProgress: (done, total) => { if (!controller.signal.aborted) setProgress({ done, total }); },
                signal: controller.signal,
            });
            if (controller.signal.aborted) return;
            const matched = matchRows(enriched, data.places);
            const picked = new Map(matched.map(r => [r.key, defaultChoice(r)]));
            setRows(matched);
            setChoices(picked);
            setDefaults(picked);
        } finally {
            if (!controller.signal.aborted) { setBusy(null); setProgress(null); }
        }
    };

    const readText = () => { const r = rowsFromText(text); if (r.length) void review(r, null); };
    const readFile = async (f: File | undefined) => {
        if (!f) return;
        setBusy('reading');
        const read = await readCaptureFile(f);
        setBusy(null);
        if (read.error && !read.rows.length) { setFile({ name: read.file, skipped: 0, error: read.error }); return; }
        void review(read.rows, { name: read.file, skipped: read.skipped, error: read.error });
    };
    const pasteClipboard = async () => {
        try { const t = await navigator.clipboard.readText(); if (t) setText(t); }
        catch { toast.info('Your browser did not allow reading the clipboard. Paste into the box instead.'); }
    };

    const manualCollections = useMemo(() => data.collections.filter(c => c.kind === 'manual').sort((a, b) => a.name.localeCompare(b.name)), [data.collections]);
    /** Changes one row (another search result): match it again and re-pick only that row. */
    const setRow = (key: string, fn: (r: CaptureRow) => CaptureRow) => {
        const current = rows?.find(r => r.key === key);
        if (!current) return;
        const [changed] = matchRows([fn(current)], data.places);
        setRows(prev => prev && prev.map(r => (r.key === key ? changed : r)));
        setChoices(c => new Map(c).set(key, defaultChoice(changed)));
    };
    const choose = (key: string, c: CaptureChoice) => setChoices(prev => new Map(prev).set(key, c));

    const save = async () => {
        if (!rows) return;
        setBusy('saving');
        try {
            const result = await saveRows(rows, choices, {
                create: p => data.create(p),
                keep: keepAll ? async (placeId, patch) => { if (!data.savedByPlace.has(placeId)) await data.keep(placeId, patch); } : undefined,
                addToCollection: target ? async ids => {
                    if (target === 'new') {
                        const name = newCollection.trim() || (file?.name.replace(/\.[a-z]+$/i, '') ?? 'Imported places');
                        await data.saveCollection({ name: name.slice(0, 120), kind: 'manual', placeIds: ids });
                        setTarget(''); // a retry adds to it by name only once: pick it from the list next time
                    } else {
                        const c = data.collections.find(x => x.id === target);
                        if (!c) throw new Error('That collection is gone.');
                        await data.saveCollection(ids.reduce((acc, id) => withPlace(acc, id, data.resolveId), c));
                    }
                } : undefined,
                file: file?.name,
            });
            setRows(result.rows);
            const parts = [result.created && `${result.created} new`, result.linked && `${result.linked} already saved`].filter(Boolean).join(', ');
            if (result.failed || result.collectionError) {
                toast.error(result.collectionError || `${result.failed} ${result.failed === 1 ? 'place' : 'places'} couldn't be saved. They are still listed; try again.`);
            } else {
                toast.success(parts ? `Added ${result.created + result.linked} ${result.created + result.linked === 1 ? 'place' : 'places'} (${parts}).` : 'Nothing to add.');
                onClose();
            }
        } catch (err) {
            toast.error(errorMessage(err, "Couldn't save. What was saved is kept."));
        } finally {
            setBusy(null);
        }
    };

    const chosen = rows ? rows.filter(r => !r.savedAs && choices.get(r.key) && rowStatus(r) === 'ready').length : 0;
    const failedBefore = rows?.some(r => r.saveError);
    const groupOf = (r: CaptureRow) => {
        if (r.savedAs) return 'saved';
        if (r.error) return 'errors';
        const d = defaults.get(r.key);
        if (!d) return 'todo';
        return d === 'new' ? 'new' : 'known';
    };
    const groups = rows ? [
        { id: 'todo', title: 'Needs you', icon: Question },
        { id: 'known', title: 'Already saved', icon: LinkSimple },
        { id: 'new', title: 'New places', icon: MapPin },
        { id: 'errors', title: 'Could not be read', icon: Warning },
        { id: 'saved', title: 'Saved', icon: CheckCircle },
    ].map(g => ({ ...g, list: rows.filter(r => groupOf(r) === g.id) })).filter(g => g.list.length) : [];

    return (
        <RpSheet
            open={open}
            onClose={onClose}
            title="Add places"
            subtitle={rows ? (busy === 'reading' ? 'Looking them up…' : 'Nothing is saved until you press Save.') : 'From a map link, coordinates, a list or a file.'}
            width={500}
            footer={rows && busy !== 'reading' ? (
                <>
                    <button type="button" className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={reset} disabled={busy === 'saving'}>
                        <ArrowCounterClockwise size={16} aria-hidden /> Start over
                    </button>
                    <button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')} disabled={!!busy || chosen === 0} onClick={() => void save()}>
                        <Check size={16} aria-hidden /> {busy === 'saving' ? 'Saving…' : failedBefore ? `Try again (${chosen})` : `Save ${chosen}`}
                    </button>
                </>
            ) : undefined}
        >
            {!rows ? (
                <div className="flex flex-col gap-4">
                    <div role="tablist" aria-label="Add from" className="flex gap-2">
                        <button type="button" role="tab" aria-selected={mode === 'paste'} className={CHOICE(mode === 'paste')} onClick={() => setMode('paste')}><LinkSimple size={16} aria-hidden /> Paste</button>
                        <button type="button" role="tab" aria-selected={mode === 'file'} className={CHOICE(mode === 'file')} onClick={() => setMode('file')}><FileText size={16} aria-hidden /> File</button>
                    </div>
                    {mode === 'paste' ? (
                        <>
                            <RpField label="Links, coordinates, Plus Codes or names">
                                {id => (
                                    <textarea
                                        id={id}
                                        value={text}
                                        onChange={e => setText(e.target.value)}
                                        rows={6}
                                        className={cn(RP_FIELD, 'resize-y py-2.5')}
                                        placeholder={'https://maps.app.goo.gl/…\n50.8467, 4.3525\n9G8F+6X Zurich\nOne place name per line'}
                                        autoComplete="off"
                                    />
                                )}
                            </RpField>
                            <p className="text-xs text-rp-muted">
                                Google Maps, Apple Maps and OpenStreetMap links work. On a phone, share a place from your maps app and copy the link here.
                            </p>
                            <div className="flex flex-wrap gap-2">
                                <button type="button" className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={() => void pasteClipboard()}><Copy size={16} aria-hidden /> Paste from clipboard</button>
                                <button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')} disabled={!text.trim()} onClick={readText}><MapPin size={16} aria-hidden /> Read</button>
                            </div>
                        </>
                    ) : (
                        <>
                            <p className="text-sm text-rp-ink">
                                A CSV with a header row (name, lat, lon, address, url, plus code, note, tags), a KML or KMZ from Google My Maps or Google Earth, or a text file with one place per line.
                            </p>
                            <input ref={fileInput} type="file" accept={FILE_TYPES} className="sr-only" aria-label="Choose a file" onChange={e => { void readFile(e.target.files?.[0]); e.target.value = ''; }} />
                            <button type="button" className={cn(PILL, 'self-start bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')} disabled={busy === 'reading'} onClick={() => fileInput.current?.click()}>
                                <UploadSimple size={16} aria-hidden /> {busy === 'reading' ? 'Reading…' : 'Choose a file'}
                            </button>
                            {file?.error ? <p role="alert" className="text-sm text-rp-rust">{file.name}: {file.error}</p> : null}
                        </>
                    )}
                </div>
            ) : busy === 'reading' ? (
                <div className="flex flex-col gap-2" aria-busy="true">
                    <p className="text-sm text-rp-ink" role="status">
                        {progress ? `Looking up ${progress.done} of ${progress.total}…` : 'Reading…'}
                    </p>
                    <div className="h-1.5 overflow-hidden rounded-full bg-rp-inset"><div className="h-full rounded-full bg-rp-ink transition-[width]" style={{ width: `${progress && progress.total ? (100 * progress.done) / progress.total : 5}%` }} /></div>
                    <p className="text-xs text-rp-muted">Names are looked up one at a time, so a long list takes a little while.</p>
                </div>
            ) : rows.length === 0 ? (
                <RpEmpty title="Nothing to add">{file?.error || 'No places were found in what you gave. Check the format and try again.'}</RpEmpty>
            ) : (
                <div className="flex flex-col gap-5">
                    {file ? (
                        <p className="text-xs text-rp-muted">
                            {file.name}: {rows.length} {rows.length === 1 ? 'place' : 'places'}{file.skipped ? `, ${file.skipped} skipped (empty rows, or lines and areas)` : ''}.
                            {file.error ? <span className="text-rp-rust"> {file.error}</span> : null}
                        </p>
                    ) : null}
                    {groups.map(g => (
                        <RpSection key={g.id} title={`${g.title} (${g.list.length})`} icon={g.icon}>
                            <ul className="flex flex-col divide-y divide-rp-line">
                                {g.list.map(r => <CaptureRowView key={r.key} row={r} choice={choices.get(r.key) ?? null} onChoose={c => choose(r.key, c)} onHit={i => setRow(r.key, x => withHit(x, i))} onName={name => setRow(r.key, x => ({ ...x, name }))} />)}
                            </ul>
                        </RpSection>
                    ))}
                    <div className="flex flex-col gap-3">
                        <RpToggle label="Add them to my places" hint="Notes and tags from a file go on your own copy; only you see them." icon={BookmarkSimple} checked={keepAll} onChange={setKeepAll} />
                        <RpField label="Also put them in a collection" icon={List}>
                            {id => (
                                <select id={id} className={RP_FIELD} value={target} onChange={e => setTarget(e.target.value)}>
                                    <option value="">No collection</option>
                                    {manualCollections.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                                    <option value="new">New collection…</option>
                                </select>
                            )}
                        </RpField>
                        {target === 'new' ? (
                            <RpField label="Collection name">{id => <input id={id} value={newCollection} onChange={e => setNewCollection(e.target.value)} className={RP_FIELD} maxLength={120} autoComplete="off" placeholder={file?.name.replace(/\.[a-z]+$/i, '') || 'Imported places'} />}</RpField>
                        ) : null}
                    </div>
                </div>
            )}
        </RpSheet>
    );
};

const CaptureRowView: React.FC<{
    row: CaptureRow;
    choice: CaptureChoice;
    onChoose: (c: CaptureChoice) => void;
    onHit: (i: number) => void;
    onName: (name: string) => void;
}> = ({ row, choice, onChoose, onHit, onName }) => {
    const status = rowStatus(row);
    const [showHits, setShowHits] = useState(false);
    const title = row.name || (row.lat !== undefined ? `${row.lat}, ${row.lon}` : row.input);
    const where = [row.where, whereOf(row)].filter(Boolean).join(' · ');
    const sameName = (row.matches || []).filter(m => m.verdict !== 'different');
    return (
        <li className="flex flex-col gap-2 py-3">
            <div className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-medium text-rp-ink">{title}</span>
                <span className="truncate text-xs text-rp-muted">{where}{row.input && row.input !== title ? ` · ${row.input}` : ''}</span>
            </div>
            {status === 'saved' ? <p className="text-xs text-rp-muted"><Check size={12} className="inline" aria-hidden /> Saved</p> : null}
            {status === 'error' ? <p className="text-sm text-rp-rust">{row.error}</p> : null}
            {row.saveError ? <p role="alert" className="text-sm text-rp-rust">Not saved: {row.saveError}</p> : null}
            {row.precision === 'view' && status !== 'saved' ? (
                <p className="text-xs text-rp-ink">This link only shows where the map was looking, not a pinned place. Check the position before saving.</p>
            ) : null}
            {row.lat !== undefined && row.lon !== undefined && status !== 'saved' ? (
                <a
                    href={`https://www.openstreetmap.org/?mlat=${row.lat}&mlon=${row.lon}#map=17/${row.lat}/${row.lon}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center gap-1 self-start text-xs font-medium text-rp-ink underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                >
                    <MapPin size={12} aria-hidden /> See {row.lat.toFixed(5)}, {row.lon.toFixed(5)} on a map<span className="sr-only"> (opens OpenStreetMap)</span>
                </a>
            ) : null}
            {status === 'name' ? (
                <RpField label="Name this place">{id => <input id={id} value={row.name || ''} onChange={e => onName(e.target.value)} className={RP_FIELD} maxLength={200} autoComplete="off" />}</RpField>
            ) : null}
            {(status === 'pick' || (row.hits && row.hits.length > 1 && status !== 'saved')) ? (
                status === 'pick' || showHits ? (
                    <div role="radiogroup" aria-label={`Which place is ${row.name || row.input}?`} className="flex flex-col gap-1">
                        <span className="text-xs text-rp-muted">{status === 'pick' ? 'Several places fit. Choose one:' : 'Choose another:'}</span>
                        {row.hits!.map((h, i) => (
                            <button key={i} type="button" role="radio" aria-checked={row.hit === i} onClick={() => { onHit(i); setShowHits(false); }} className={cn(CHOICE(row.hit === i), 'justify-start rounded-rp-tile py-2')}>
                                <span className="flex min-w-0 flex-col"><span className="truncate">{h.name}</span>{h.subtitle ? <span className="truncate text-xs opacity-75">{h.subtitle}</span> : null}</span>
                            </button>
                        ))}
                    </div>
                ) : (
                    <button type="button" className="self-start text-xs font-medium text-rp-ink underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-rp-muted" onClick={() => setShowHits(true)}>
                        Not this one? {row.hits!.length - 1} other {row.hits!.length === 2 ? 'place fits' : 'places fit'}
                    </button>
                )
            ) : null}
            {status === 'ready' ? (
                <div role="radiogroup" aria-label={`What to do with ${title}`} className="flex flex-wrap gap-2">
                    {sameName.map(m => (
                        <button key={m.place.id} type="button" role="radio" aria-checked={choice === m.place.id} onClick={() => onChoose(m.place.id)} className={CHOICE(choice === m.place.id)}>
                            {m.verdict === 'same' ? `Already saved: “${m.place.name}”` : `${VERDICT_LABEL.maybe}: “${m.place.name}”`}
                        </button>
                    ))}
                    <button type="button" role="radio" aria-checked={choice === 'new'} onClick={() => onChoose('new')} className={CHOICE(choice === 'new')}>Save as a new place</button>
                    <button type="button" role="radio" aria-checked={choice === null} onClick={() => onChoose(null)} className={CHOICE(choice === null)}>Skip</button>
                </div>
            ) : null}
        </li>
    );
};
