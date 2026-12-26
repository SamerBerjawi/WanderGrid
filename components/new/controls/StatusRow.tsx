import React from 'react';
import { Check, type Icon } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';

export type StatusTone = 'green' | 'ink' | 'gold' | 'muted';

const TONE_CLASS: Record<StatusTone, { active: string; icon: string }> = {
    green: { active: 'border-rp-green/60 bg-rp-green/15 text-rp-ink', icon: 'text-rp-green' },
    ink: { active: 'border-rp-ink/45 bg-rp-ink/10 text-rp-ink', icon: 'text-rp-ink' },
    gold: { active: 'border-at-gold/60 bg-at-gold-soft text-rp-ink', icon: 'text-at-gold' },
    muted: { active: 'border-rp-muted/60 bg-rp-line/70 text-rp-ink', icon: 'text-rp-muted' },
};

export interface StatusRowItem<T extends string> {
    value: T;
    label: string;
    icon: Icon;
    tone: StatusTone;
}

/**
 * Compact multi-select status checklist row (never styled like navigation tabs).
 */
export function StatusRow<T extends string>({
    label,
    hint = 'Multi-select',
    items,
    selected,
    onToggle,
    className,
}: {
    label: string;
    hint?: string;
    items: StatusRowItem<T>[];
    selected: T[];
    onToggle: (value: T) => void;
    className?: string;
}) {
    return (
        <div className={cn('space-y-2.5 rounded-rp-inset border border-rp-line/70 bg-rp-inset/45 p-3', className)}>
            <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-rp-muted">{label}</p>
                {hint ? <span className="text-xs text-rp-muted">{hint}</span> : null}
            </div>
            <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
                {items.map(opt => {
                    const active = selected.includes(opt.value);
                    const tone = TONE_CLASS[opt.tone];
                    return (
                        <button
                            key={opt.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => onToggle(opt.value)}
                            className={cn(
                                'inline-flex min-h-11 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium outline-none transition-colors duration-150 md:min-h-9',
                                'focus-visible:ring-2 focus-visible:ring-rp-muted focus-visible:ring-offset-1 focus-visible:ring-offset-rp-surface',
                                active ? tone.active : 'border-rp-line bg-rp-surface text-rp-muted hover:text-rp-ink'
                            )}
                        >
                            <opt.icon size={15} className={active ? tone.icon : 'text-rp-muted'} aria-hidden />
                            <span>{opt.label}</span>
                            {active ? <Check size={13} className={tone.icon} aria-hidden /> : null}
                        </button>
                    );
                })}
            </div>
        </div>
    );
}
