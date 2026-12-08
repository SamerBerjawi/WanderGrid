import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { Trip } from '../../../types';
import { journal, newJournalId, takeQuickEntry, type JournalEntry } from '../../../services/journal';
import { places as placesApi } from '../../../services/places';
import { entriesByDay, journalMarkdown, JOURNAL_LIMITS, MOOD_TEXT, MOODS, type Mood } from '../../../backend_files/journal/journalCore.mjs';
import type { VisitRecord } from '../../../backend_files/places/visitCore.mjs';
import { tripToday, tripZoneOn } from '../../../utils/liveDay';
import { formatDate } from '../../../utils/formatters';
import { errorMessage, toast } from '../../../services/toast';
import { RpChip, RpEmpty, RpSection, RpSheet } from '../ui';
import { RP_FIELD } from '../fields';
import ParticleButton from '../../kokonutui/particle-button';
import { DownloadSimple, Lock, PencilSimple, Plus, Trash } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';
import { AttachmentList } from '../AttachmentList';
import { attachmentsAvailable } from '../../../services/attachments';

/**
 * The trip's journal (WG-18, D-30): the member's own daily entries, by day. Private to the author (never part of trip
 * sharing). Entries can point at the day's places, trip items and the member's visits; nothing is copied.
 */

const PILL = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50';
const CARD = 'rounded-rp-card bg-rp-surface p-4 rp-shadow-rest sm:p-5';
const MOOD_TONE: Record<Mood, string> = {
    great: 'bg-rp-green/15 text-rp-green', good: 'bg-rp-green/10 text-rp-ink', okay: 'bg-rp-inset text-rp-ink', tired: 'bg-rp-mustard/25 text-rp-ink', rough: 'bg-rp-rust/15 text-rp-rust',
};

const tripDays = (trip: Trip): string[] => {
    const out: string[] = [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(trip.startDate || '')) return out;
    const end = trip.endDate || trip.startDate;
    for (let d = trip.startDate; d <= end && out.length < 120; d = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) out.push(d);
    return out;
};
const dayNumber = (trip: Trip, date: string) => Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${trip.startDate}T00:00:00Z`)) / 86_400_000) + 1;

/** The day's items that point at a place: what an entry can link to. */
interface Linkable { itemId: string; placeId: string; name: string; visitId?: string; outcome?: VisitRecord['outcome'] }
const linkablesOn = (trip: Trip, date: string, visits: VisitRecord[]): Linkable[] => {
    const byItem = new Map(visits.filter(v => v.tripId === trip.id && v.itemId).map(v => [v.itemId!, v]));
    const out: Linkable[] = [];
    const add = (itemId: string, placeId: string | undefined, name: string) => {
        if (!placeId) return;
        const v = byItem.get(itemId);
        out.push({ itemId, placeId, name, visitId: v?.id, outcome: v?.outcome });
    };
    (trip.activities || []).filter(a => a.date === date).forEach(a => add(a.id, a.placeId, a.title || a.location || 'Activity'));
    (trip.accommodations || []).filter(s => s.checkInDate <= date && date <= s.checkOutDate).forEach(s => add(s.id, s.placeId, s.name));
    (trip.locations || []).filter(l => l.startDate <= date && date <= (l.endDate || l.startDate)).forEach(l => add(l.id, l.placeId, l.name));
    return out;
};

const placeNames = (trip: Trip): Map<string, string> => {
    const m = new Map<string, string>();
    (trip.activities || []).forEach(a => a.placeId && m.set(a.placeId, a.title || a.location || ''));
    (trip.accommodations || []).forEach(s => s.placeId && m.set(s.placeId, s.name));
    (trip.locations || []).forEach(l => l.placeId && m.set(l.placeId, l.name));
    return m;
};

const EntrySheet: React.FC<{ trip: Trip; entry: JournalEntry | null; date: string; visits: VisitRecord[]; onClose: () => void; onSaved: (e: JournalEntry) => void; onDeleted: (id: string) => void }> = ({ trip, entry, date: initialDate, visits, onClose, onSaved, onDeleted }) => {
    const days = useMemo(() => tripDays(trip), [trip]);
    const [date, setDate] = useState(entry?.date || initialDate);
    const [title, setTitle] = useState(entry?.title || '');
    const [body, setBody] = useState(entry?.body || '');
    const [mood, setMood] = useState<Mood | null>(entry?.mood ?? null);
    const [highlights, setHighlights] = useState((entry?.highlights || []).join('\n'));
    const [items, setItems] = useState<Set<string>>(new Set(entry?.itemIds || []));
    const linkables = useMemo(() => linkablesOn(trip, date, visits), [trip, date, visits]);

    const save = async () => {
        const hl = highlights.split('\n').map(s => s.trim()).filter(Boolean);
        if (hl.length > JOURNAL_LIMITS.highlights) { toast.error(`Keep it to ${JOURNAL_LIMITS.highlights} highlights.`); throw new Error('highlights'); }
        if (!title.trim() && !body.trim() && !hl.length) { toast.error('Write a title, a few words or a highlight.'); throw new Error('empty'); }
        const chosen = linkables.filter(l => items.has(l.itemId));
        const rec: JournalEntry = {
            ...(entry || {}),
            id: entry?.id || newJournalId(), tripId: trip.id, date,
            timezone: (tripToday(trip, new Date()).date === date ? tripToday(trip, new Date()).zone : tripZoneOn(trip, date)) || null,
            title: title.trim() || null, body: body.trim() || null, mood, highlights: hl,
            itemIds: chosen.map(l => l.itemId), placeIds: [...new Set(chosen.map(l => l.placeId))], visitIds: chosen.map(l => l.visitId).filter((x): x is string => !!x),
            updatedAt: new Date().toISOString(), ...(entry ? {} : { createdAt: new Date().toISOString() }),
        };
        try {
            const saved = entry ? await journal.save(rec) : await journal.create(rec);
            onSaved(saved);
            onClose();
        } catch (e) { toast.error(errorMessage(e, "The entry wasn't saved.")); throw e; }
    };
    const remove = async () => {
        if (!entry) return;
        try { await journal.remove(entry.id); onDeleted(entry.id); onClose(); }
        catch (e) { toast.error(errorMessage(e, "The entry wasn't deleted.")); }
    };

    return (
        <RpSheet open onClose={onClose} title={entry ? 'Journal entry' : 'New journal entry'} subtitle="Only you can read it" width={480}
            footer={
                <>
                    {entry ? <button type="button" onClick={() => void remove()} aria-label="Delete this entry" className={cn(PILL, 'bg-rp-inset text-rp-rust hover:bg-rp-line')}><Trash size={16} aria-hidden /></button> : null}
                    <ParticleButton onClick={save} pendingLabel="Saving" successLabel="Saved" errorLabel="Couldn't save">{entry ? 'Save' : 'Save entry'}</ParticleButton>
                </>
            }>
            <div className="flex flex-col gap-4" data-testid="journal-sheet">
                <label className="flex flex-col gap-1 text-sm text-rp-ink">Day
                    <select className={cn(RP_FIELD, 'min-h-11')} value={date} onChange={e => { setDate(e.target.value); setItems(new Set()); }}>
                        {days.map(d => <option key={d} value={d}>{`Day ${dayNumber(trip, d)} · ${formatDate(d, 'short')}`}</option>)}
                    </select>
                </label>
                <label className="flex flex-col gap-1 text-sm text-rp-ink">Title
                    <input className={cn(RP_FIELD, 'min-h-11')} value={title} onChange={e => setTitle(e.target.value)} maxLength={JOURNAL_LIMITS.title} placeholder="Harbour day" />
                </label>
                <div className="flex flex-col gap-1">
                    <span id="journal-mood" className="text-sm text-rp-ink">Mood (optional)</span>
                    <div role="group" aria-labelledby="journal-mood" className="flex flex-wrap gap-2">
                        {MOODS.map(m => <RpChip key={m} selected={mood === m} onClick={() => setMood(mood === m ? null : m)}>{MOOD_TEXT[m]}</RpChip>)}
                    </div>
                </div>
                <label className="flex flex-col gap-1 text-sm text-rp-ink">Highlights (one per line, up to {JOURNAL_LIMITS.highlights})
                    <textarea className={cn(RP_FIELD, 'min-h-20 py-2')} value={highlights} onChange={e => setHighlights(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1 text-sm text-rp-ink">What happened
                    <textarea className={cn(RP_FIELD, 'min-h-40 py-2')} value={body} onChange={e => setBody(e.target.value)} maxLength={JOURNAL_LIMITS.body} />
                </label>
                {linkables.length ? (
                    <RpSection title="Places that day">
                        <div className="flex flex-wrap gap-2" role="group" aria-label="Places that day">
                            {linkables.map(l => (
                                <RpChip key={l.itemId} selected={items.has(l.itemId)} onClick={() => setItems(s => { const n = new Set(s); if (n.has(l.itemId)) n.delete(l.itemId); else n.add(l.itemId); return n; })}>
                                    {l.name}{l.outcome === 'visited' ? ' · went' : l.outcome ? ' · skipped' : ''}
                                </RpChip>
                            ))}
                        </div>
                    </RpSection>
                ) : null}
                {entry ? (
                    <AttachmentList kind="journal" entityId={entry.id} title="Photos" thumbnails emptyText="No photos yet. Add a few from the day." />
                ) : attachmentsAvailable() ? <p className="text-xs text-rp-muted">Save the entry, then open it again to add photos.</p> : null}
                <p className="flex items-start gap-2 text-xs text-rp-muted"><Lock size={14} className="mt-0.5 shrink-0" aria-hidden />Your journal is not part of the trip: people on the trip and share links never see it, nor its photos.</p>
            </div>
        </RpSheet>
    );
};

export const TripJournal: React.FC<{ trip: Trip }> = ({ trip }) => {
    const [entries, setEntries] = useState<JournalEntry[] | null>(null);
    const [visits, setVisits] = useState<VisitRecord[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [editing, setEditing] = useState<{ entry: JournalEntry | null; date: string } | null>(null);
    const today = tripToday(trip, new Date()).date;
    const defaultDay = today >= trip.startDate && today <= (trip.endDate || trip.startDate) ? today : trip.startDate;

    const load = useCallback(() => {
        journal.list().then(list => { setEntries(list.filter(e => e.tripId === trip.id)); setError(null); }).catch(e => setError(errorMessage(e, "Couldn't load the journal.")));
        placesApi.visits().then(v => setVisits(v.filter(x => x.tripId === trip.id))).catch(() => setVisits([]));
    }, [trip.id]);
    useEffect(() => { load(); }, [load]);
    useEffect(() => { const d = takeQuickEntry(trip.id); if (d) setEditing({ entry: null, date: d }); }, [trip.id]);

    const names = useMemo(() => placeNames(trip), [trip]);
    const days = useMemo(() => entriesByDay(entries || []), [entries]);

    const exportMd = () => {
        const md = journalMarkdown(trip.name, entries || [], { placeName: id => names.get(id) || null, dayLabel: d => `Day ${dayNumber(trip, d)} · ${formatDate(d, 'short-with-year')}` });
        const blob = new Blob([md], { type: 'text/markdown' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `${trip.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'trip'}-journal.md`;
        document.body.appendChild(a); a.click(); a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    return (
        <section aria-labelledby="trip-journal" className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 id="trip-journal" className="text-base font-medium text-rp-ink">Journal</h2>
                    <p className="flex items-center gap-1.5 text-xs text-rp-muted"><Lock size={12} aria-hidden /> Private: only you can read your entries.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={!entries?.length} onClick={exportMd} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}><DownloadSimple size={16} aria-hidden /> Export</button>
                    <button type="button" onClick={() => setEditing({ entry: null, date: defaultDay })} className={cn(PILL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')}><Plus size={16} aria-hidden /> Write an entry</button>
                </div>
            </div>
            {error ? <p role="alert" className={cn(CARD, 'text-sm text-rp-rust')}>{error}</p>
                : entries === null ? <p role="status" className={cn(CARD, 'text-sm text-rp-muted')}>Loading the journal</p>
                : !entries.length ? <div className={CARD}><RpEmpty title="Nothing written yet">Write a few lines about the day, a mood and its highlights, and link the places you went. Only you can read it.</RpEmpty></div>
                : (
                    <ol className="flex flex-col gap-4" aria-label="Journal days">
                        {days.map(({ date, entries: list }) => (
                            <li key={date} className="flex flex-col gap-2">
                                <h3 className="rp-tabular px-1 text-sm font-semibold text-rp-ink">Day {dayNumber(trip, date)} · {formatDate(date, 'short-with-year')}</h3>
                                {list.map(e => (
                                    <article key={e.id} aria-label={e.title || `Entry for ${formatDate(date, 'short')}`} className={cn(CARD, 'flex flex-col gap-2')}>
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="flex min-w-0 flex-wrap items-center gap-2">
                                                {e.title ? <h4 className="font-semibold text-rp-ink">{e.title}</h4> : null}
                                                {e.mood ? <span className={cn('inline-flex min-h-6 items-center rounded-full px-2.5 text-xs font-medium', MOOD_TONE[e.mood])}>{MOOD_TEXT[e.mood]}</span> : null}
                                            </div>
                                            <button type="button" onClick={() => setEditing({ entry: e, date })} aria-label={`Edit ${e.title || 'entry'}`} className={cn(PILL, 'shrink-0 bg-rp-inset px-3 text-rp-ink hover:bg-rp-line')}><PencilSimple size={16} aria-hidden /></button>
                                        </div>
                                        {e.highlights?.length ? <ul className="list-disc pl-5 text-sm text-rp-ink">{e.highlights.map((h, i) => <li key={i}>{h}</li>)}</ul> : null}
                                        {e.body ? <p className="whitespace-pre-line text-sm text-rp-ink">{e.body}</p> : null}
                                        {e.placeIds?.length ? <p className="text-xs text-rp-muted">Places: {e.placeIds.map(id => names.get(id)).filter(Boolean).join(', ')}</p> : null}
                                    </article>
                                ))}
                            </li>
                        ))}
                    </ol>
                )}
            {editing ? (
                <EntrySheet trip={trip} entry={editing.entry} date={editing.date} visits={visits} onClose={() => setEditing(null)}
                    onSaved={saved => setEntries(list => [...(list || []).filter(x => x.id !== saved.id), saved])}
                    onDeleted={id => setEntries(list => (list || []).filter(x => x.id !== id))} />
            ) : null}
        </section>
    );
};

export default TripJournal;
