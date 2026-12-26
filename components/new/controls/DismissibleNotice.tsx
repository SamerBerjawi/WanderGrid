import React, { useState } from 'react';
import { X, type Icon } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';

/**
 * Slim, single-line dismissible warning or tip row (e.g., duplicate records).
 * Uses a plain underlined text action instead of a competing solid-black pill.
 */
export const DismissibleNotice: React.FC<{
    message: string;
    actionLabel?: string;
    onAction?: () => void;
    storageKey?: string;
    icon?: Icon;
    className?: string;
}> = ({ message, actionLabel, onAction, storageKey, icon: IconC, className }) => {
    const [dismissed, setDismissed] = useState(() => {
        if (!storageKey) return false;
        try { return sessionStorage.getItem(storageKey) === '1'; } catch { return false; }
    });

    if (dismissed) return null;

    const handleDismiss = () => {
        setDismissed(true);
        if (storageKey) {
            try { sessionStorage.setItem(storageKey, '1'); } catch { /* ignore */ }
        }
    };

    return (
        <div
            role="status"
            className={cn(
                'flex items-center justify-between gap-2 rounded-rp-inset border border-at-gold/35 bg-rp-mustard/20 py-1.5 pl-3 pr-1.5 text-sm text-rp-ink',
                className
            )}
        >
            <div className="flex min-w-0 flex-1 items-center gap-2">
                {IconC ? <IconC size={15} className="shrink-0 text-rp-ochre" aria-hidden /> : null}
                <p className="min-w-0 text-xs sm:text-sm leading-snug">
                    <span>{message}</span>
                    {actionLabel && onAction ? (
                        <>
                            {' · '}
                            <button
                                type="button"
                                onClick={onAction}
                                className="inline font-semibold text-rp-ink underline underline-offset-2 outline-none hover:opacity-75 focus-visible:ring-2 focus-visible:ring-rp-muted"
                            >
                                {actionLabel}
                            </button>
                        </>
                    ) : null}
                </p>
            </div>
            <button
                type="button"
                aria-label="Dismiss notice"
                onClick={handleDismiss}
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-rp-muted outline-none hover:bg-rp-ink/10 hover:text-rp-ink focus-visible:ring-2 focus-visible:ring-rp-muted md:size-8"
            >
                <X size={15} aria-hidden />
            </button>
        </div>
    );
};
