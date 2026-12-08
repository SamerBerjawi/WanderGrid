import React, { useEffect, useMemo, useState } from 'react';
import type { CollectionKind, CollectionRecord, RuleCondition, RuleField, SmartRule } from '../../../backend_files/places/collectionCore.mjs';
import { PLACE_STATES, RULE_FIELDS, collectionProblem } from '../../../backend_files/places/collectionCore.mjs';
import { PLACE_CATEGORIES, foldName } from '../../../backend_files/places/placeCore.mjs';
import type { PlaceRecord } from '../../../services/places';
import type { PlacesData } from '../../../hooks/usePlaces';
import { errorMessage, toast } from '../../../services/toast';
import { RpChip, RpSection, RpSheet } from '../ui';
import { RP_FIELD, RpField } from '../fields';
import { CaretDown, CaretUp, Funnel, List, MagnifyingGlass, Plus, Star, Trash, X } from '../../ui/hugeicons';
import { CATEGORY_LABEL, whereOf } from './placeUi';
import { FIELD_LABEL, MONTH_SHORT, STATE_LABEL, blankCondition } from './collectionUi';
import { cn } from '../../../utils/cn';

const PILL = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50';
const ICON_BTN = 'flex size-11 shrink-0 items-center justify-center rounded-full text-rp-muted outline-none hover:bg-rp-line hover:text-rp-ink focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-40';

const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter(x => x !== v) : [...list, v]);

/** The value editor for one rule condition. */
const ConditionEditor: React.FC<{
    c: RuleCondition;
    onChange: (c: RuleCondition) => void;
    tags: string[];
    countries: string[];
    myPlaces: PlaceRecord[];
}> = ({ c, onChange, tags, countries, myPlaces }) => {
    const chips = <T extends string | number>(all: readonly T[], values: T[], label: (v: T) => string, set: (v: T[]) => void) => (
        <div className="flex flex-wrap gap-2">
            {all.map(v => <RpChip key={String(v)} selected={values.includes(v)} onClick={() => { const next = toggle(values, v); if (next.length) set(next); }}>{label(v)}</RpChip>)}
        </div>
    );
    switch (c.field) {
        case 'category': return chips(PLACE_CATEGORIES, c.values, v => CATEGORY_LABEL[v], values => onChange({ ...c, values }));
        case 'state': return chips(PLACE_STATES, c.values, v => STATE_LABEL[v], values => onChange({ ...c, values }));
        case 'month': return chips(Array.from({ length: 12 }, (_, i) => i + 1), c.values, m => MONTH_SHORT[m - 1], values => onChange({ ...c, values }));
        case 'tag': return chips([...new Set([...tags, ...c.values])], c.values, v => v, values => onChange({ ...c, values }));
        case 'country': return chips([...new Set([...countries, ...c.values])].sort(), c.values, v => v, values => onChange({ ...c, values }));
        case 'rating':
            return (
                <div role="group" aria-label="At least" className="flex flex-wrap gap-1">
                    {[1, 2, 3, 4, 5].map(n => (
                        <button key={n} type="button" aria-label={`At least ${n} of 5`} aria-pressed={c.min === n} onClick={() => onChange({ ...c, min: n })}
                            className="flex size-11 items-center justify-center rounded-full outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted">
                            <Star size={20} weight={n <= c.min ? 'fill' : 'regular'} className={n <= c.min ? 'text-rp-ochre' : 'text-rp-muted'} aria-hidden />
                        </button>
                    ))}
                </div>
            );
        case 'near':
            return (
                <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
                    <RpField label="Place">
                        {id => (
                            <select id={id} className={RP_FIELD} value={c.placeId || ''} onChange={e => {
                                const p = myPlaces.find(x => x.id === e.target.value);
                                if (p) onChange({ ...c, placeId: p.id, label: p.name, lat: p.lat, lon: p.lon });
                            }}>
                                {myPlaces.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                            </select>
                        )}
                    </RpField>
                    <RpField label="Within km">
                        {id => <input id={id} type="number" min={0.1} max={20000} step="any" inputMode="decimal" className={RP_FIELD} value={c.km}
                            onChange={e => { const km = Number(e.target.value); if (km > 0) onChange({ ...c, km }); }} />}
                    </RpField>
                </div>
            );
        default: return null;
    }
};

/**
 * Makes or edits a collection (WG-04 slice 4c). A list keeps the places the member puts in it, in their order. A
 * smart collection keeps rules and shows whatever of the member's places meet them, updated as places change.
 */
export const CollectionSheet: React.FC<{
    /** The collection to edit, `new` for a new one, null when closed. */
    collection: CollectionRecord | 'new' | null;
    onClose: () => void;
    onSaved?: (c: CollectionRecord) => void;
    data: PlacesData;
}> = ({ collection, onClose, onSaved, data }) => {
    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [kind, setKind] = useState<CollectionKind>('manual');
    const [placeIds, setPlaceIds] = useState<string[]>([]);
    const [rule, setRule] = useState<SmartRule>({ v: 1, match: 'all', conditions: [] });
    const [search, setSearch] = useState('');
    const [busy, setBusy] = useState(false);
    const existing = collection && collection !== 'new' ? collection : null;

    useEffect(() => {
        if (!collection) return;
        setName(existing?.name || '');
        setDescription(existing?.description || '');
        setKind(existing?.kind || 'manual');
        setPlaceIds(existing?.kind === 'manual' ? [...(existing.placeIds || [])] : []);
        setRule(existing?.kind === 'smart' && existing.rule ? existing.rule : { v: 1, match: 'all', conditions: [{ field: 'state', values: ['not_visited'] }] });
        setSearch('');
    }, [collection === 'new' ? 'new' : existing?.id, existing?.version]); // eslint-disable-line react-hooks/exhaustive-deps

    // The member's own places (saved or visited): what smart rules look through and what lists usually hold.
    const myPlaces = useMemo(() => data.places.filter(p => data.savedByPlace.has(p.id) || data.summaries.has(p.id)).sort((a, b) => a.name.localeCompare(b.name)), [data.places, data.savedByPlace, data.summaries]);
    const tags = useMemo(() => [...new Set(data.saved.flatMap(s => s.tags || []))].sort((a, b) => a.localeCompare(b)), [data.saved]);
    const countries = useMemo(() => [...new Set(myPlaces.map(p => p.countryCode?.toUpperCase()).filter((c): c is string => !!c))], [myPlaces]);

    const record: CollectionRecord = {
        ...(existing || {}),
        id: existing?.id || 'collection-preview-0000',
        name: name.trim(),
        description: description.trim() || null,
        kind,
        ...(kind === 'manual' ? { placeIds, rule: undefined } : { rule, placeIds: undefined }),
    } as CollectionRecord;
    const problem = collectionProblem(record);
    const preview = useMemo(() => (problem ? [] : data.membersOf(record)), [problem, JSON.stringify(record), data.membersOf]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!collection) return <RpSheet open={false} onClose={onClose} title="">{null}</RpSheet>;

    const save = async () => {
        setBusy(true);
        try {
            const { id: _id, ...rest } = record;
            const saved = await data.saveCollection(existing ? record : rest);
            toast.success(existing ? 'Collection saved.' : `Made "${saved.name}".`);
            onSaved?.(saved);
            onClose();
        } catch (err) {
            toast.error(errorMessage(err, "Couldn't save the collection."));
        } finally {
            setBusy(false);
        }
    };
    const remove = async () => {
        if (!existing) return;
        setBusy(true);
        try { await data.removeCollection(existing); onClose(); } catch (err) { toast.error(errorMessage(err, "Couldn't delete the collection.")); } finally { setBusy(false); }
    };

    const setCondition = (i: number, c: RuleCondition) => setRule(r => ({ ...r, conditions: r.conditions.map((x, k) => (k === i ? c : x)) }));
    const addCondition = (field: RuleField) => {
        let c = blankCondition(field);
        if (field === 'tag' && tags.length) c = { field, values: [tags[0]] };
        if (field === 'country' && countries.length) c = { field, values: [countries[0]] };
        if (field === 'near' && myPlaces.length) c = { field, placeId: myPlaces[0].id, label: myPlaces[0].name, lat: myPlaces[0].lat, lon: myPlaces[0].lon, km: 5 };
        if (c) setRule(r => ({ ...r, conditions: [...r.conditions, c!] }));
    };
    const available = (f: RuleField) => (f === 'tag' ? tags.length > 0 : f === 'country' ? countries.length > 0 : f === 'near' ? myPlaces.length > 0 : true);
    const used = new Set(rule.conditions.map(c => c.field));

    const byId = new Map(data.places.map(p => [p.id, p]));
    const members = placeIds.map(id => byId.get(data.resolveId(id))).filter((p): p is PlaceRecord => !!p);
    const q = foldName(search);
    const addable = (q ? data.places.filter(p => [p.name, ...(p.aliases || [])].some(n => foldName(n).includes(q))) : myPlaces)
        .filter(p => !placeIds.some(id => data.resolveId(id) === p.id)).slice(0, 12);
    const move = (i: number, by: number) => setPlaceIds(list => {
        const next = [...list];
        const [x] = next.splice(i, 1);
        next.splice(i + by, 0, x);
        return next;
    });

    return (
        <RpSheet
            open
            onClose={onClose}
            title={existing ? 'Edit collection' : 'New collection'}
            subtitle={problem ? undefined : `${preview.length} ${preview.length === 1 ? 'place' : 'places'}`}
            footer={
                <>
                    {existing ? <button type="button" className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')} disabled={busy} onClick={() => void remove()}><Trash size={16} aria-hidden /> Delete</button> : null}
                    <button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')} disabled={busy || !!problem} onClick={() => void save()}>Save collection</button>
                </>
            }
        >
            <div className="flex flex-col gap-5">
                <RpField label="Name">{id => <input id={id} value={name} onChange={e => setName(e.target.value)} className={RP_FIELD} maxLength={120} autoComplete="off" placeholder="Rainy day museums" />}</RpField>
                <RpField label="Description (optional)">{id => <input id={id} value={description} onChange={e => setDescription(e.target.value)} className={RP_FIELD} maxLength={1000} autoComplete="off" />}</RpField>
                <div role="group" aria-label="Kind of collection" className="flex flex-wrap gap-2">
                    <RpChip selected={kind === 'manual'} onClick={() => setKind('manual')}><List size={16} aria-hidden /> List I keep</RpChip>
                    <RpChip selected={kind === 'smart'} onClick={() => setKind('smart')}><Funnel size={16} aria-hidden /> Smart (by rules)</RpChip>
                </div>

                {kind === 'manual' ? (
                    <>
                        <RpSection title={members.length ? `In this list (${members.length})` : 'In this list'} icon={List}>
                            {members.length ? (
                                <ol className="flex flex-col py-1">
                                    {members.map((p, i) => (
                                        <li key={p.id} className="flex items-center gap-1">
                                            <span className="flex min-w-0 flex-1 flex-col px-2">
                                                <span className="truncate text-sm font-medium text-rp-ink">{p.name}</span>
                                                <span className="truncate text-xs text-rp-muted">{whereOf(p) || (p.category ? CATEGORY_LABEL[p.category] : '')}</span>
                                            </span>
                                            <button type="button" className={ICON_BTN} aria-label={`Move ${p.name} up`} disabled={i === 0} onClick={() => move(i, -1)}><CaretUp size={14} aria-hidden /></button>
                                            <button type="button" className={ICON_BTN} aria-label={`Move ${p.name} down`} disabled={i === members.length - 1} onClick={() => move(i, 1)}><CaretDown size={14} aria-hidden /></button>
                                            <button type="button" className={ICON_BTN} aria-label={`Take ${p.name} out`} onClick={() => setPlaceIds(list => list.filter(id => data.resolveId(id) !== p.id))}><X size={14} aria-hidden /></button>
                                        </li>
                                    ))}
                                </ol>
                            ) : <p className="py-2 text-sm text-rp-muted">Add places below.</p>}
                        </RpSection>
                        <RpSection title="Add places" icon={Plus}>
                            <RpField label="Search places" icon={MagnifyingGlass}>{id => <input id={id} value={search} onChange={e => setSearch(e.target.value)} className={RP_FIELD} autoComplete="off" />}</RpField>
                            <ul className="flex flex-col py-1">
                                {addable.map(p => (
                                    <li key={p.id}>
                                        <button type="button" onClick={() => setPlaceIds(list => [...list, p.id])} aria-label={`Add ${p.name}`}
                                            className="flex min-h-11 w-full items-center gap-3 rounded-rp-tile px-2 text-left outline-none hover:bg-rp-line/60 focus-visible:ring-2 focus-visible:ring-rp-muted">
                                            <Plus size={16} className="shrink-0 text-rp-muted" aria-hidden />
                                            <span className="truncate text-sm text-rp-ink">{p.name}</span>
                                            <span className="ml-auto truncate text-xs text-rp-muted">{whereOf(p)}</span>
                                        </button>
                                    </li>
                                ))}
                                {!addable.length ? <li className="py-2 text-sm text-rp-muted">{q ? 'No places match.' : 'Save places first, then add them here.'}</li> : null}
                            </ul>
                        </RpSection>
                    </>
                ) : (
                    <>
                        <div role="group" aria-label="Match" className="flex flex-wrap items-center gap-2">
                            <RpChip selected={rule.match === 'all'} onClick={() => setRule(r => ({ ...r, match: 'all' }))}>All rules</RpChip>
                            <RpChip selected={rule.match === 'any'} onClick={() => setRule(r => ({ ...r, match: 'any' }))}>Any rule</RpChip>
                        </div>
                        {rule.conditions.map((c, i) => (
                            <RpSection key={`${c.field}-${i}`} title={FIELD_LABEL[c.field]} icon={Funnel}
                                action={<button type="button" className={ICON_BTN} aria-label={`Remove the ${FIELD_LABEL[c.field].toLowerCase()} rule`} onClick={() => setRule(r => ({ ...r, conditions: r.conditions.filter((_, k) => k !== i) }))}><X size={14} aria-hidden /></button>}>
                                <div className="py-2"><ConditionEditor c={c} onChange={next => setCondition(i, next)} tags={tags} countries={countries} myPlaces={myPlaces} /></div>
                            </RpSection>
                        ))}
                        <div className="flex flex-col gap-2">
                            <p className="text-xs font-medium text-rp-muted">Add a rule</p>
                            <div className="flex flex-wrap gap-2">
                                {RULE_FIELDS.filter(f => !used.has(f) && available(f)).map(f => (
                                    <button key={f} type="button" className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={() => addCondition(f)}><Plus size={14} aria-hidden /> {FIELD_LABEL[f]}</button>
                                ))}
                            </div>
                        </div>
                        <RpSection title={`Matches now (${preview.length})`} icon={List}>
                            <p className="py-2 text-sm text-rp-ink">{preview.length ? preview.slice(0, 8).map(p => p.name).join(', ') + (preview.length > 8 ? ` and ${preview.length - 8} more` : '') : 'None of your places yet.'}</p>
                            <p className="pb-2 text-xs text-rp-muted">Looks through your saved and visited places, and follows them as they change.</p>
                        </RpSection>
                    </>
                )}
                {problem && name.trim() ? <p className="text-xs text-rp-rust" role="status">{problem === 'rule needs 1 to 12 conditions' ? 'Add at least one rule.' : problem}</p> : null}
            </div>
        </RpSheet>
    );
};

