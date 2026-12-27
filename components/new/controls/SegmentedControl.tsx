import React, { useRef } from 'react';
import type { Icon } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';
import { haptic } from '../../../services/nativeBridge';

export interface SegmentedOption<T extends string> {
    value: T;
    label: string;
    count?: number;
    icon?: Icon;
}

export interface SegmentedControlProps<T extends string> {
    label: string;
    value: T;
    options: SegmentedOption<T>[];
    onChange: (value: T) => void;
    stretch?: boolean;
    compact?: boolean;
    /** `dark` is for dark editorial headers such as the Travel Passport cover. */
    tone?: 'default' | 'dark';
    className?: string;
}

/**
 * Neutral segmented control for 2–3 views of the same data.
 * Uses a recessed track and an elevated neutral thumb — never a solid-dark pill.
 */
export function SegmentedControl<T extends string>({
    label,
    value,
    options,
    onChange,
    stretch = false,
    compact = false,
    tone = 'default',
    className,
}: SegmentedControlProps<T>) {
    const refs = useRef<(HTMLButtonElement | null)[]>([]);

    const onKeyDown = (e: React.KeyboardEvent, idx: number) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
        e.preventDefault();
        const last = options.length - 1;
        const next = e.key === 'Home' ? 0
            : e.key === 'End' ? last
            : (idx + (e.key === 'ArrowRight' ? 1 : -1) + options.length) % options.length;
        onChange(options[next].value);
        if (options[next].value !== value) haptic('selection');
        refs.current[next]?.focus();
    };

    return (
        <div
            role="tablist"
            aria-label={label}
            className={cn(
                'inline-flex rounded-full p-1',
                stretch && 'flex w-full',
                tone === 'dark' ? 'bg-white/10' : 'bg-rp-inset border border-rp-line/60',
                className
            )}
        >
            {options.map((opt, idx) => {
                const IconC = opt.icon;
                const selected = opt.value === value;
                return (
                    <button
                        key={opt.value}
                        ref={el => { refs.current[idx] = el; }}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        tabIndex={selected ? 0 : -1}
                        onClick={() => {
                            if (opt.value !== value) haptic('selection');
                            onChange(opt.value);
                        }}
                        onKeyDown={e => onKeyDown(e, idx)}
                        className={cn(
                            'inline-flex items-center justify-center gap-1.5 rounded-full font-medium whitespace-nowrap outline-none transition-all duration-150',
                            'focus-visible:ring-2 focus-visible:ring-rp-muted',
                            compact ? 'min-h-11 px-3 text-xs md:min-h-8 md:px-2.5' : 'min-h-11 px-4 text-sm md:min-h-9 md:px-3.5',
                            stretch && 'flex-1',
                            tone === 'dark'
                                ? selected
                                    ? 'bg-white/25 text-at-passport-ink rp-shadow-soft'
                                    : 'text-at-passport-ink/75 hover:text-at-passport-ink'
                                : selected
                                    ? 'bg-rp-surface dark:bg-rp-line text-rp-ink rp-shadow-rest'
                                    : 'text-rp-muted hover:text-rp-ink'
                        )}
                    >
                        {IconC ? <IconC size={compact ? 14 : 15} aria-hidden /> : null}
                        <span>{opt.label}</span>
                        {opt.count !== undefined ? (
                            <span className="rp-tabular text-xs opacity-70">{opt.count}</span>
                        ) : null}
                    </button>
                );
            })}
        </div>
    );
}
