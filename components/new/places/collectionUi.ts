import type { PlaceState, RuleCondition, RuleField } from '../../../backend_files/places/collectionCore.mjs';
import { CATEGORY_LABEL } from './placeUi';

/** Words for smart collection rules (WG-04). */
export const FIELD_LABEL: Record<RuleField, string> = {
    category: 'Category', tag: 'My tag', country: 'Country', state: 'My status', month: 'Month visited', rating: 'My rating', near: 'Near a place',
};
export const STATE_LABEL: Record<PlaceState, string> = { saved: 'Saved', visited: 'Visited', not_visited: 'Not visited yet', skipped: 'Skipped' };
export const MONTH_SHORT = Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat(undefined, { month: 'short' }).format(new Date(2001, i, 1)));

/** A condition in a few words, for the collection list. */
export const conditionText = (c: RuleCondition): string => {
    switch (c.field) {
        case 'category': return c.values.map(v => CATEGORY_LABEL[v]).join(' or ');
        case 'tag': return `tagged ${c.values.join(' or ')}`;
        case 'country': return `in ${c.values.join(' or ')}`;
        case 'state': return c.values.map(v => STATE_LABEL[v].toLowerCase()).join(' or ');
        case 'month': return `visited in ${c.values.map(m => MONTH_SHORT[m - 1]).join(' or ')}`;
        case 'rating': return `rated ${c.min}+`;
        case 'near': return `within ${c.km} km of ${c.label || 'a point'}`;
        default: return '';
    }
};

/** A new condition for a field, with a sensible first value. */
export const blankCondition = (field: RuleField): RuleCondition | null => {
    switch (field) {
        case 'category': return { field, values: ['museum'] };
        case 'state': return { field, values: ['not_visited'] };
        case 'rating': return { field, min: 4 };
        case 'month': return { field, values: [new Date().getMonth() + 1] };
        default: return null; // tag, country and near need a value the member picks first
    }
};
