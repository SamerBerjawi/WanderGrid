import React from 'react';
import { Funnel } from '../../ui/hugeicons';
import { RpSheet } from '../ui';
import { cn } from '../../../utils/cn';

/**
 * Shared mobile filter pattern (`<768px`): a compact trigger button with an active-count badge
 * paired with a modal bottom sheet featuring a sticky Reset + Show N results footer.
 */

export const MobileFilterTrigger: React.FC<{
    activeCount: number;
    onClick: () => void;
    label?: string;
    className?: string;
}> = ({ activeCount, onClick, label = 'Filters', className }) => (
    <button
        type="button"
        onClick={onClick}
        aria-label={activeCount > 0 ? `${label} (${activeCount} active)` : label}
        className={cn(
            'inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full bg-rp-surface px-4 text-sm font-medium text-rp-ink outline-none rp-shadow-soft transition-transform duration-100 hover:bg-rp-inset active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-rp-muted',
            className
        )}
    >
        <Funnel size={16} className={activeCount > 0 ? 'text-rp-ink' : 'text-rp-muted'} aria-hidden />
        <span>{label}</span>
        {activeCount > 0 ? (
            <span className="rp-tabular inline-flex min-w-5 items-center justify-center rounded-full bg-rp-ink px-1.5 text-2xs font-semibold leading-5 text-rp-on-ink">
                {activeCount}
            </span>
        ) : null}
    </button>
);

export const MobileFilterSheet: React.FC<{
    open: boolean;
    onClose: () => void;
    title?: string;
    activeCount: number;
    onReset?: () => void;
    resultCount?: number;
    resultNoun?: { one: string; many: string };
    children: React.ReactNode;
}> = ({ open, onClose, title = 'Filters', activeCount, onReset, resultCount, resultNoun, children }) => {
    const noun = resultCount === 1 ? (resultNoun?.one ?? 'result') : (resultNoun?.many ?? 'results');
    const ctaLabel = resultCount !== undefined ? `Show ${resultCount.toLocaleString('en-US')} ${noun}` : 'Done';

    return (
        <RpSheet
            open={open}
            onClose={onClose}
            title={title}
            modal
            footer={
                <>
                    {onReset && activeCount > 0 ? (
                        <button
                            type="button"
                            onClick={onReset}
                            className="inline-flex min-h-11 items-center rounded-full bg-rp-inset px-5 text-sm font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted"
                        >
                            Reset
                        </button>
                    ) : (
                        <span />
                    )}
                    <button
                        type="button"
                        onClick={onClose}
                        className="rp-tabular inline-flex min-h-11 items-center rounded-full bg-rp-ink px-6 text-sm font-medium text-rp-on-ink outline-none transition-transform duration-100 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-rp-muted"
                    >
                        {ctaLabel}
                    </button>
                </>
            }
        >
            <div className="flex flex-col gap-4 pb-2">{children}</div>
        </RpSheet>
    );
};
