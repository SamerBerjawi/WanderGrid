import React from 'react';
import { TripMenu, type TripMenuItem } from '../trips/TripMenu';
import { cn } from '../../../utils/cn';

export type OverflowMenuItem = TripMenuItem;

/**
 * Rare/secondary actions overflow (`...`) button.
 * Reuses TripMenu: floating menu on desktop, native Vaul iOS Action Sheet on mobile.
 */
export const OverflowMenu: React.FC<{
    label?: string;
    items: OverflowMenuItem[];
    className?: string;
}> = ({ label = 'More actions', items, className }) => (
    <TripMenu
        label={label}
        items={items}
        triggerClassName={cn(
            'border border-rp-line bg-rp-surface text-rp-ink rp-shadow-soft hover:bg-rp-inset',
            className
        )}
    />
);
