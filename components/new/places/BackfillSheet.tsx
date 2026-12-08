import React, { useEffect, useMemo, useState } from 'react';
import type { PlaceRecord } from '../../../backend_files/places/placeCore.mjs';
import type { PlacesData } from '../../../hooks/usePlaces';
import { useScope } from '../../../hooks/useScope';
import { isMyTrip } from '../../../utils/scope';
import { applyLinks, backfillItems, backfillProposals, type BackfillProposal, type StudioBackfillPlace } from '../../../utils/placeBackfill';
import { studio } from '../../../services/tripStudio';
import { dataService } from '../../../services/dataService';
import { errorMessage, toast } from '../../../services/toast';
import { RpEmpty, RpSection, RpSheet, RpToggle } from '../ui';
import { BookmarkSimple, Check, LinkSimple, MapPin, Plus, Question } from '../../ui/hugeicons';
import { CATEGORY_LABEL } from './placeUi';
import { cn } from '../../../utils/cn';

const PILL = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50';

/** What the member chose for a proposal: a saved place's id, `new`, or skip (left out of the map). */
type Choice = string;

const KIND_TEXT = { activity: 'Activity', stop: 'Stop', studio: 'Trip Studio' } as const;

/** The Studio places in the member's drafts, with positions from the installed packs. */
async function studioPlaces(): Promise<StudioBackfillPlace[]> {
    try {
        const drafts = await studio.drafts();
        const out: StudioBackfillPlace[] = [];
        for (const d of drafts) {
            const ids = [...new Set(d.items.filter(i => i.state !== 'skip').map(i => i.placeId))];
            for (let i = 0; i < ids.length; i += 100) {
                const page = await studio.places({ pack: d.packId, ids: ids.slice(i, i + 100), all: true, limit: 100 }).catch(() => null);
                for (const p of page?.places || []) out.push({ packId: d.packId, id: p.id, name: p.name, lat: p.lat, lon: p.lon, categories: p.categories, draftName: d.name });
            }
        }
        return out;
    } catch {
        return []; // No Studio, or no packs installed: trips alone.
    }
}

/**
 * Find places in your trips (WG-03 slice 3c): proposes shared places for the member's own trip activities and stops
 * that have a position, and for the places in their Studio drafts. Grouped by confidence: linking to a saved place,
 * needing a decision, or new. Nothing is written until "Save"; running it again proposes nothing already linked.
 */
export const BackfillSheet: React.FC<{ open: boolean; onClose: () => void; data: PlacesData }> = ({ open, onClose, data }) => {
    const { user } = useScope();
    const [studioList, setStudioList] = useState<StudioBackfillPlace[] | null>(null);
    const [choices, setChoices] = useState<Map<string, Choice>>(new Map());
    const [keepAll, setKeepAll] = useState(true);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!open) return;
        setStudioList(null);
        void studioPlaces().then(setStudioList);
    }, [open]);

    const myTrips = useMemo(() => data.trips.filter(t => isMyTrip(t, user)), [data.trips, user]);
    const proposals = useMemo(
        () => (studioList ? backfillProposals(backfillItems(myTrips, studioList, data.places), data.places) : []),
        [myTrips, studioList, data.places],
    );
    // Defaults: link where there is one sure match, save new places, leave "maybe" for the member to decide.
    useEffect(() => {
        setChoices(new Map(proposals.flatMap(p => (p.kind === 'link' ? [[p.id, p.candidates[0].id]] : p.kind === 'new' ? [[p.id, 'new']] : [])) as [string, Choice][]));
    }, [proposals]);

    const choose = (p: BackfillProposal, c: Choice | null) => setChoices(prev => {
        const next = new Map(prev);
        if (c === null) next.delete(p.id); else next.set(p.id, c);
        return next;
    });

    const accept = async () => {
        setBusy(true);
        let placesSaved = 0;
        try {
            const links = new Map<string, string>();
            for (const p of proposals) {
                const c = choices.get(p.id);
                if (!c) continue;
                let place: PlaceRecord | undefined = c === 'new' ? undefined : data.byId.get(c);
                if (!place) {
                    place = await data.create({ name: p.name, lat: p.lat, lon: p.lon, category: p.category, countryCode: p.countryCode, refs: p.refs.length ? p.refs : undefined, aliases: [...new Set(p.items.map(i => i.name))].filter(n => n !== p.name).slice(0, 20) });
                    placesSaved++;
                }
                if (keepAll && !data.savedByPlace.has(place.id)) await data.keep(place.id);
                for (const item of p.items) if (item.kind !== 'studio') links.set(item.key, place.id);
            }
            const changed = applyLinks(myTrips, links);
            for (const trip of changed) await dataService.updateTrip(trip);
            await data.reload();
            toast.success(`Saved ${placesSaved} new ${placesSaved === 1 ? 'place' : 'places'} and linked ${links.size} trip ${links.size === 1 ? 'item' : 'items'}.`);
            onClose();
        } catch (err) {
            // What was written stays written and is not proposed again; reload so the list shows what is left.
            toast.error(errorMessage(err, "Couldn't finish. What was saved is kept; open this again for the rest."));
            await data.reload();
        } finally {
            setBusy(false);
        }
    };

    const chosen = proposals.filter(p => choices.has(p.id)).length;
    const groups: { kind: BackfillProposal['kind']; title: string; icon: typeof MapPin }[] = [
        { kind: 'link', title: 'Already saved: link them', icon: LinkSimple },
        { kind: 'review', title: 'Might be a saved place: you decide', icon: Question },
        { kind: 'new', title: 'New places', icon: Plus },
    ];

    return (
        <RpSheet
            open={open}
            onClose={onClose}
            title="Find places in your trips"
            subtitle="Nothing is saved until you press Save."
            width={460}
            footer={proposals.length ? (
                <>
                    <span className="text-sm text-rp-muted">{chosen} of {proposals.length} chosen</span>
                    <button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')} disabled={busy || chosen === 0} onClick={() => void accept()}>
                        <Check size={16} aria-hidden /> {busy ? 'Saving…' : 'Save'}
                    </button>
                </>
            ) : undefined}
        >
            {studioList === null || data.loading ? (
                <p className="text-sm text-rp-muted" aria-busy="true">Looking through your trips and Studio drafts…</p>
            ) : proposals.length === 0 ? (
                <RpEmpty title="Nothing to add">Every activity and stop with a position is already linked, and your Studio places are saved.</RpEmpty>
            ) : (
                <div className="flex flex-col gap-5">
                    {groups.map(g => {
                        const list = proposals.filter(p => p.kind === g.kind);
                        if (!list.length) return null;
                        const allOn = list.every(p => choices.has(p.id));
                        return (
                            <RpSection
                                key={g.kind}
                                title={`${g.title} (${list.length})`}
                                icon={g.icon}
                                action={g.kind !== 'review' ? (
                                    <button type="button" className="inline-flex min-h-11 items-center px-2 text-xs font-medium text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted" onClick={() => list.forEach(p => choose(p, allOn ? null : g.kind === 'link' ? p.candidates[0].id : 'new'))}>
                                        {allOn ? 'Skip all' : 'Choose all'}
                                    </button>
                                ) : undefined}
                            >
                                <ul className="flex flex-col divide-y divide-rp-line">
                                    {list.map(p => <ProposalRow key={p.id} p={p} choice={choices.get(p.id) ?? null} onChoose={c => choose(p, c)} />)}
                                </ul>
                            </RpSection>
                        );
                    })}
                    <RpToggle label="Add them to my places" hint="Only you see your places list, notes and ratings." icon={BookmarkSimple} checked={keepAll} onChange={setKeepAll} />
                </div>
            )}
        </RpSheet>
    );
};

const ProposalRow: React.FC<{ p: BackfillProposal; choice: Choice | null; onChoose: (c: Choice | null) => void }> = ({ p, choice, onChoose }) => {
    const options: { value: Choice; label: string }[] = p.kind === 'new'
        ? [{ value: 'new', label: 'Save as a new place' }]
        : [...p.candidates.map(c => ({ value: c.id, label: `Link to “${c.name}”` })), { value: 'new', label: 'Save as a new place' }];
    return (
        <li className="flex flex-col gap-2 py-3">
            <div className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-medium text-rp-ink">{p.name}{p.category ? <span className="font-normal text-rp-muted"> · {CATEGORY_LABEL[p.category]}</span> : null}</span>
                <span className="text-xs text-rp-muted">
                    {p.items.map(i => `${KIND_TEXT[i.kind]} in ${i.tripName || `“${i.draftName}”`}`).join(' · ')}
                </span>
            </div>
            <div role="radiogroup" aria-label={`What to do with ${p.name}`} className="flex flex-wrap gap-2">
                {options.map(o => (
                    <button
                        key={o.value}
                        type="button"
                        role="radio"
                        aria-checked={choice === o.value}
                        onClick={() => onChoose(o.value)}
                        className={cn(PILL, 'min-h-11 text-left', choice === o.value ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-inset text-rp-ink hover:bg-rp-line')}
                    >
                        {o.label}
                    </button>
                ))}
                <button type="button" role="radio" aria-checked={choice === null} onClick={() => onChoose(null)} className={cn(PILL, choice === null ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>
                    Skip
                </button>
            </div>
        </li>
    );
};
