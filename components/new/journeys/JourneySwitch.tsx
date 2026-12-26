import React from 'react';
import { openPage } from '../../../utils/appNavigation';
import { Airplane, Train } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';

/** Flights | Road trips: the two journey logs share one place in the menu, and this switches between them. */
const ITEMS = [
    { id: 'flights', label: 'Flights', path: '/flights', icon: Airplane },
    { id: 'roadtrips', label: 'Road trips', path: '/roadtrips', icon: Train },
] as const;

export const JourneySwitch: React.FC<{ current: 'flights' | 'roadtrips' }> = ({ current }) => (
    <nav aria-label="Journey logs" className="inline-flex w-fit items-center gap-0.5 rounded-full border border-rp-line/60 bg-rp-inset p-1">
        {ITEMS.map(i => {
            const active = i.id === current;
            return (
                <button
                    key={i.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => { if (!active) openPage(i.path); }}
                    className={cn(
                        'inline-flex min-h-11 items-center gap-2 rounded-full px-3.5 text-sm font-medium outline-none transition-all duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted md:min-h-9',
                        active
                            ? 'bg-rp-surface dark:bg-rp-line text-rp-ink rp-shadow-rest'
                            : 'text-rp-muted hover:text-rp-ink'
                    )}
                >
                    <i.icon size={15} aria-hidden /> {i.label}
                </button>
            );
        })}
    </nav>
);
