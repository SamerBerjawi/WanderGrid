import type { PlaceCategory } from '../../../backend_files/places/placeCore.mjs';
import type { Place as SearchPlace } from '../../../services/placeSearch';
import { Bank, Bed, Buildings, Bus, Camera, ForkKnife, MapPin, Mountains, ShoppingBag, Ticket, Wine, type Icon } from '../../ui/hugeicons';

/** Labels and icons for the coarse place categories (backend_files/places/placeCore.mjs). */
export const CATEGORY_LABEL: Record<PlaceCategory, string> = {
    sight: 'Sight', museum: 'Museum', nature: 'Nature', food: 'Food', drink: 'Drinks', shop: 'Shop',
    stay: 'Stay', transport: 'Transport', venue: 'Venue', city: 'City', other: 'Other',
};

export const CATEGORY_ICON: Record<PlaceCategory, Icon> = {
    sight: Camera, museum: Bank, nature: Mountains, food: ForkKnife, drink: Wine, shop: ShoppingBag,
    stay: Bed, transport: Bus, venue: Ticket, city: Buildings, other: MapPin,
};

/** A category guessed from a geocoder result's kind; the person can change it before saving. */
export const categoryOfSearchKind = (kind: SearchPlace['kind']): PlaceCategory | undefined => {
    switch (kind) {
        case 'city': case 'region': return 'city';
        case 'station': case 'port': case 'airport': return 'transport';
        case 'poi': return 'sight';
        default: return undefined;
    }
};

/** A readable "where" line: locality and country code. */
export const whereOf = (p: { locality?: string; countryCode?: string }) => [p.locality, p.countryCode?.toUpperCase()].filter(Boolean).join(', ');

export const VERDICT_LABEL = { same: 'Same place', maybe: 'Might be the same', different: 'Different' } as const;
