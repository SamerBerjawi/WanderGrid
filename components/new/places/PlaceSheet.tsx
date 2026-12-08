import React, { useEffect, useState } from 'react';
import type { PlaceCategory, PlaceRef } from '../../../backend_files/places/placeCore.mjs';
import { PLACE_CATEGORIES } from '../../../backend_files/places/placeCore.mjs';
import type { PlaceMatch, PlaceRecord } from '../../../services/places';
import type { PlacesData } from '../../../hooks/usePlaces';
import { errorMessage, toast } from '../../../services/toast';
import { RpChip, RpSection, RpSheet } from '../ui';
import { RP_FIELD, RpField } from '../fields';
import { ArrowSquareOut, ArrowsMerge, BookmarkSimple, CalendarCheck, Compass, Funnel, List, MapPin, PencilSimple, Plus, Star, Suitcase } from '../../ui/hugeicons';
import type { VisitRecord } from '../../../backend_files/places/visitCore.mjs';
import { formatDate } from '../../../utils/formatters';
import { captureText } from './placeUi';
import { VisitSheet } from './VisitSheet';
import { VisitPrompt } from './VisitPrompt';
import { OUTCOME_ICON, OUTCOME_LABEL, visitDateLabel } from './visitUi';
import { openPage } from '../../../utils/appNavigation';
import { CATEGORY_LABEL, VERDICT_LABEL, whereOf } from './placeUi';
import { cn } from '../../../utils/cn';

const PILL = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50';
const KIND_LABEL = { stay: 'Stay', activity: 'Activity', stop: 'Stop' } as const;

/** A link to the provider's own page for an id, where it has a public one. */
const refLink = (r: PlaceRef): { label: string; href?: string } => {
    switch (r.provider) {
        case 'wikidata': return { label: `Wikidata ${r.externalId}`, href: `https://www.wikidata.org/wiki/${r.externalId}` };
        case 'osm': return { label: `OpenStreetMap ${r.externalId}`, href: `https://www.openstreetmap.org/${r.externalId}` };
        case 'studio': return { label: `Trip Studio ${r.externalId.split(':')[0]}` };
        case 'google': return { label: 'Google Maps', href: `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(r.externalId)}` };
        case 'tripadvisor': return { label: 'Tripadvisor', href: `https://www.tripadvisor.com/${encodeURIComponent(r.externalId)}` };
        default: return { label: `${r.provider} ${r.externalId}` };
    }
};

/**
 * One place (WG-03): the member's own note, tags and rating; which trips use it; its shared details and provider
 * ids; and possible duplicates to merge (with Undo) or earlier merges to undo.
 */
export const PlaceSheet: React.FC<{ place: PlaceRecord | null; onClose: () => void; data: PlacesData; onDiscover?: (place: PlaceRecord) => void }> = ({ place, onClose, data, onDiscover }) => {
    const mine = place ? data.savedByPlace.get(place.id) : undefined;
    const [note, setNote] = useState('');
    const [tags, setTags] = useState('');
    const [rating, setRating] = useState<number | undefined>();
    const [editing, setEditing] = useState(false);
    const [name, setName] = useState('');
    const [category, setCategory] = useState<PlaceCategory | undefined>();
    const [dupes, setDupes] = useState<PlaceMatch[]>([]);
    const [busy, setBusy] = useState(false);
    const [visitEdit, setVisitEdit] = useState<VisitRecord | 'new' | null>(null);

    useEffect(() => {
        if (!place) return;
        setVisitEdit(null);
        setNote(mine?.note || '');
        setTags((mine?.tags || []).join(', '));
        setRating(mine?.rating);
        setEditing(false);
        setName(place.name);
        setCategory(place.category);
        setDupes([]);
        data.match(place).then(m => setDupes(m.filter(x => x.place.id !== place.id))).catch(() => setDupes([]));
    }, [place?.id, place?.version, mine?.version]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!place) return <RpSheet open={false} onClose={onClose} title="">{null}</RpSheet>;
    // Adding or editing a visit takes over the sheet; closing it comes back here.
    if (visitEdit) return <VisitSheet place={place} visit={visitEdit === 'new' ? null : visitEdit} onClose={() => setVisitEdit(null)} data={data} />;
    const uses = data.uses.get(place.id) || [];
    const visits = data.visitsByPlace.get(place.id) || [];
    const prompts = data.status.prompts.filter(i => i.placeId === place.id);
    const planned = data.status.planned.filter(i => i.placeId === place.id);
    const tripName = (id?: string | null) => (id ? data.trips.find(t => t.id === id)?.name : undefined);

    const run = async (fn: () => Promise<unknown>, failure: string) => {
        setBusy(true);
        try { await fn(); } catch (err) { toast.error(errorMessage(err, failure)); } finally { setBusy(false); }
    };
    const saveMine = () => run(async () => {
        const tagList = [...new Set(tags.split(',').map(t => t.trim()).filter(Boolean))].slice(0, 20);
        await data.keep(place.id, { note: note.trim() || undefined, tags: tagList.length ? tagList : undefined, rating });
        toast.success('Saved to your places.');
    }, "Couldn't save your note.");
    const saveDetails = () => run(async () => {
        await data.update({ ...place, name: name.trim() || place.name, category });
        setEditing(false);
    }, "Couldn't change this place.");

    return (
        <RpSheet
            open
            onClose={onClose}
            title={place.name}
            subtitle={[whereOf(place), place.category ? CATEGORY_LABEL[place.category] : ''].filter(Boolean).join(' · ') || undefined}
            footer={
                <>
                    {onDiscover ? (
                        <button type="button" className={cn(PILL, 'mr-auto bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={() => onDiscover(place)}>
                            <Compass size={16} aria-hidden /> Nearby
                        </button>
                    ) : null}
                    {mine ? (
                        <button type="button" className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')} disabled={busy} onClick={() => void run(() => data.forget(place.id), "Couldn't remove it.")}>
                            Remove from my places
                        </button>
                    ) : null}
                    <button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')} disabled={busy} onClick={() => void saveMine()}>
                        <BookmarkSimple size={16} aria-hidden /> {mine ? 'Save' : 'Add to my places'}
                    </button>
                </>
            }
        >
            <div className="flex flex-col gap-5">
                <RpSection title="My notes (only you see these)" icon={BookmarkSimple}>
                    <div role="group" aria-label="My rating" className="flex flex-wrap gap-1 py-2">
                        {[1, 2, 3, 4, 5].map(n => (
                            <button
                                key={n}
                                type="button"
                                aria-label={`${n} of 5`}
                                aria-pressed={rating === n}
                                onClick={() => setRating(rating === n ? undefined : n)}
                                className="flex size-11 items-center justify-center rounded-full outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted"
                            >
                                <Star size={20} weight={rating !== undefined && n <= rating ? 'fill' : 'regular'} className={rating !== undefined && n <= rating ? 'text-rp-ochre' : 'text-rp-muted'} aria-hidden />
                            </button>
                        ))}
                    </div>
                    <RpField label="Note">{id => <textarea id={id} value={note} onChange={e => setNote(e.target.value)} rows={2} maxLength={2000} className={cn(RP_FIELD, 'resize-none py-2.5')} />}</RpField>
                    <RpField label="Tags (comma separated)">{id => <input id={id} value={tags} onChange={e => setTags(e.target.value)} className={RP_FIELD} placeholder="coffee, rainy day" autoComplete="off" />}</RpField>
                </RpSection>

                <RpSection
                    title="My visits (only you see these)"
                    icon={CalendarCheck}
                    action={<button type="button" onClick={() => setVisitEdit('new')} className="inline-flex min-h-11 items-center gap-1 px-2 text-xs font-medium text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"><Plus size={14} aria-hidden /> Add a visit</button>}
                >
                    {prompts.length ? (
                        <div className="pt-2">
                            <p className="text-xs font-medium text-rp-muted">Did you go?</p>
                            <ul>{prompts.map(i => <VisitPrompt key={`${i.tripId}/${i.itemId}`} item={i} placeName={place.name} onAnswer={data.answer} />)}</ul>
                        </div>
                    ) : null}
                    {planned.length ? (
                        <ul className="flex flex-col gap-1 py-2" aria-label="Planned">
                            {planned.map(i => (
                                <li key={`${i.tripId}/${i.itemId}`} className="text-sm text-rp-ink">
                                    Planned · {formatDate(i.date, 'short-with-year')} · <span className="text-rp-muted">{i.tripName}</span>
                                </li>
                            ))}
                        </ul>
                    ) : null}
                    {visits.length ? (
                        <ul className="flex flex-col gap-1 py-1">
                            {visits.map(v => {
                                const IconC = OUTCOME_ICON[v.outcome];
                                const trip = tripName(v.tripId);
                                return (
                                    <li key={v.id}>
                                        <button type="button" onClick={() => setVisitEdit(v)} className="flex min-h-11 w-full items-center gap-3 rounded-rp-tile px-2 text-left outline-none hover:bg-rp-line/60 focus-visible:ring-2 focus-visible:ring-rp-muted" aria-label={`Edit visit: ${OUTCOME_LABEL[v.outcome]}, ${visitDateLabel(v)}`}>
                                            <IconC size={16} className={v.outcome === 'visited' ? 'shrink-0 text-rp-green' : 'shrink-0 text-rp-muted'} aria-hidden />
                                            <span className="flex min-w-0 flex-1 flex-col">
                                                <span className="truncate text-sm font-medium text-rp-ink">{visitDateLabel(v)}</span>
                                                <span className="truncate text-xs text-rp-muted">{[OUTCOME_LABEL[v.outcome], trip, v.note].filter(Boolean).join(' · ')}</span>
                                            </span>
                                            {v.rating ? <span className="flex shrink-0 items-center gap-0.5 text-xs text-rp-ink rp-tabular"><Star size={14} weight="fill" className="text-rp-ochre" aria-hidden />{v.rating}<span className="sr-only"> of 5</span></span> : null}
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    ) : !prompts.length && !planned.length ? <p className="py-2 text-sm text-rp-muted">No visits yet. Add one, or link this place from a trip.</p> : null}
                </RpSection>

                <RpSection title="My collections" icon={List}>
                    {data.collections.length ? (
                        <>
                            <div role="group" aria-label="In my lists" className="flex flex-wrap gap-2 py-2">
                                {data.collections.filter(c => c.kind === 'manual').map(c => {
                                    const inside = (c.placeIds || []).some(id => data.resolveId(id) === place.id);
                                    return <RpChip key={c.id} selected={inside} onClick={() => void run(() => data.togglePlaceIn(c, place.id, !inside), "Couldn't change the list.")}>{c.name}</RpChip>;
                                })}
                            </div>
                            {(() => {
                                const smart = data.collections.filter(c => c.kind === 'smart' && data.membersOf(c).some(p => p.id === place.id));
                                return smart.length ? <p className="flex items-center gap-1.5 pb-2 text-xs text-rp-muted"><Funnel size={14} aria-hidden /> Also in {smart.map(c => c.name).join(', ')} (smart)</p> : null;
                            })()}
                        </>
                    ) : <p className="py-2 text-sm text-rp-muted">Make a collection from the Collections view of the Places tab.</p>}
                </RpSection>

                <RpSection title={uses.length ? `Used in ${uses.length} ${uses.length === 1 ? 'trip item' : 'trip items'}` : 'Not used in a trip yet'} icon={Suitcase}>
                    {uses.length ? (
                        <ul className="flex flex-col gap-1 py-1">
                            {uses.map((u, i) => (
                                <li key={`${u.trip.id}-${i}`}>
                                    <button type="button" onClick={() => openPage(`/trip/${u.trip.id}`)} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-rp-tile px-2 text-left outline-none hover:bg-rp-line/60 focus-visible:ring-2 focus-visible:ring-rp-muted">
                                        <span className="flex min-w-0 flex-col">
                                            <span className="truncate text-sm font-medium text-rp-ink">{u.trip.name}</span>
                                            <span className="truncate text-xs text-rp-muted">{KIND_LABEL[u.kind]} · {u.label}</span>
                                        </span>
                                        <ArrowSquareOut size={16} className="shrink-0 text-rp-muted" aria-hidden />
                                    </button>
                                </li>
                            ))}
                        </ul>
                    ) : <p className="py-2 text-sm text-rp-muted">Link it from a stay or activity in a trip.</p>}
                </RpSection>

                <RpSection
                    title="Details (shared with your household)"
                    icon={MapPin}
                    action={!editing ? <button type="button" onClick={() => setEditing(true)} className="inline-flex min-h-11 items-center gap-1 px-2 text-xs font-medium text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"><PencilSimple size={14} aria-hidden /> Edit</button> : undefined}
                >
                    {editing ? (
                        <>
                            <RpField label="Name">{id => <input id={id} value={name} onChange={e => setName(e.target.value)} className={RP_FIELD} maxLength={200} autoComplete="off" />}</RpField>
                            <div role="group" aria-label="Category" className="flex flex-wrap gap-2 py-2">
                                {PLACE_CATEGORIES.map(c => <RpChip key={c} selected={category === c} onClick={() => setCategory(category === c ? undefined : c)}>{CATEGORY_LABEL[c]}</RpChip>)}
                            </div>
                            <div className="flex gap-2 pb-2">
                                <button type="button" className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={() => { setEditing(false); setName(place.name); setCategory(place.category); }}>Cancel</button>
                                <button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')} disabled={busy || !name.trim()} onClick={() => void saveDetails()}>Save details</button>
                            </div>
                        </>
                    ) : (
                        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 py-2 text-sm">
                            {place.aliases?.length ? <><dt className="text-rp-muted">Also known as</dt><dd className="text-rp-ink">{place.aliases.join(', ')}</dd></> : null}
                            <dt className="text-rp-muted">Position</dt><dd className="rp-tabular text-rp-ink">{place.lat.toFixed(5)}, {place.lon.toFixed(5)}</dd>
                            {place.capture ? <><dt className="text-rp-muted">Added</dt><dd className="text-rp-ink">{captureText(place.capture)}</dd></> : null}
                            {(place.refs || []).map(r => {
                                const l = refLink(r);
                                return (
                                    <React.Fragment key={`${r.provider}:${r.externalId}`}>
                                        <dt className="text-rp-muted">Source</dt>
                                        <dd>{l.href ? <a href={l.href} target="_blank" rel="noreferrer noopener" className="text-rp-ink underline underline-offset-2">{l.label}</a> : <span className="text-rp-ink">{l.label}</span>}</dd>
                                    </React.Fragment>
                                );
                            })}
                        </dl>
                    )}
                </RpSection>

                {dupes.length > 0 || place.merged?.length ? (
                    <RpSection title="Duplicates" icon={ArrowsMerge}>
                        <ul className="flex flex-col gap-1 py-1">
                            {dupes.map(m => (
                                <li key={m.place.id} className="flex min-h-11 items-center justify-between gap-3">
                                    <span className="flex min-w-0 flex-col">
                                        <span className="truncate text-sm font-medium text-rp-ink">{m.place.name}</span>
                                        <span className="truncate text-xs text-rp-muted">{VERDICT_LABEL[m.verdict]} · {m.reasons.join(', ')}</span>
                                    </span>
                                    <button type="button" className={cn(PILL, 'shrink-0 bg-rp-inset text-rp-ink hover:bg-rp-line')} disabled={busy} onClick={() => void run(() => data.merge(place, m.place), "Couldn't merge these places.")}>
                                        Merge here
                                    </button>
                                </li>
                            ))}
                            {(place.merged || []).map(entry => (
                                <li key={entry.id} className="flex min-h-11 items-center justify-between gap-3">
                                    <span className="min-w-0 truncate text-sm text-rp-ink">Merged: {entry.addedAliases[0] || 'another place'}</span>
                                    <button type="button" className={cn(PILL, 'shrink-0 bg-rp-inset text-rp-ink hover:bg-rp-line')} disabled={busy} onClick={() => void run(() => data.unmerge(place, entry.id), "Couldn't undo the merge.")}>
                                        Unmerge
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </RpSection>
                ) : null}
            </div>
        </RpSheet>
    );
};
