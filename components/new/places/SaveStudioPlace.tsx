import React, { useState } from 'react';
import type { PlaceCategory, PlaceRef } from '../../../backend_files/places/placeCore.mjs';
import type { StudioPlaceDetail } from '../../../types/tripStudio';
import { usePlaces } from '../../../hooks/usePlaces';
import { PlacePickerSheet, type PlaceSeed } from './PlacePickerSheet';
import { BookmarkSimple, Check } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';

/** A Studio category, mapped to the coarse place category (first one that maps wins). */
const STUDIO_CATEGORY: Record<string, PlaceCategory> = {
    'museums-art': 'museum', nature: 'nature', 'parks-gardens': 'nature', beaches: 'nature', wildlife: 'nature', 'hiking-adventure': 'nature',
    'food-markets': 'food', nightlife: 'drink', shopping: 'shop', 'theme-parks': 'venue', 'events-festivals': 'venue',
    iconic: 'sight', 'culture-history': 'sight', heritage: 'sight', religious: 'sight', architecture: 'sight', photography: 'sight',
};

/** The seed a Studio pack place gives the place picker: its position, its pack id and its Wikidata id. */
export const studioSeed = (detail: StudioPlaceDetail): PlaceSeed => {
    const p = detail.place;
    const refs: PlaceRef[] = [];
    if (detail.pack?.id) refs.push({ provider: 'studio', externalId: `${detail.pack.id}:${p.id}` });
    if (p.wikidata && /^Q[1-9][0-9]{0,11}$/.test(p.wikidata)) refs.push({ provider: 'wikidata', externalId: p.wikidata });
    return {
        name: p.name,
        lat: p.lat ?? undefined,
        lon: p.lon ?? undefined,
        category: p.categories.map(c => STUDIO_CATEGORY[c]).find(Boolean) || 'sight',
        countryCode: detail.countryCode || undefined,
        refs,
    };
};

/**
 * "Save to my places" for a Studio place (WG-03). The saved place keeps the pack and Wikidata ids, so it is found
 * again rather than saved twice, and it stays when the pack is updated or removed.
 */
export const SaveStudioPlace: React.FC<{ detail: StudioPlaceDetail; className?: string }> = ({ detail, className }) => {
    const [open, setOpen] = useState(false);
    const [savedName, setSavedName] = useState<string | null>(null);
    const data = usePlaces(open, { withTrips: false });
    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
                className={cn('inline-flex min-h-11 items-center gap-2 self-start rounded-full bg-rp-inset px-4 text-sm font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted', className)}
            >
                {savedName ? <Check size={16} className="text-rp-green" aria-hidden /> : <BookmarkSimple size={16} aria-hidden />}
                {savedName ? 'In my places' : 'Save to my places'}
            </button>
            <PlacePickerSheet open={open} onClose={() => setOpen(false)} data={data} seed={open ? studioSeed(detail) : null} mode="save" direct onPicked={p => setSavedName(p.name)} />
        </>
    );
};
