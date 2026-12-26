import React from 'react';
import type { Icon } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';

export interface PrimaryButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
    icon?: Icon;
    /** Accessible name (required when iconOnly is true). */
    label?: string;
    iconOnly?: boolean;
}

/**
 * The sole solid-dark primary action per screen (`bg-rp-ink text-rp-on-ink`).
 * All secondary actions, view switches, filters, and menus use neutral surface styling.
 */
export const PrimaryButton = React.forwardRef<HTMLButtonElement, PrimaryButtonProps>(function PrimaryButton(
    { icon: IconC, label, iconOnly = false, className, children, type = 'button', ...rest },
    ref
) {
    return (
        <button
            ref={ref}
            type={type}
            aria-label={label}
            title={iconOnly ? label : undefined}
            className={cn(
                'inline-flex shrink-0 items-center justify-center rounded-full bg-rp-ink text-rp-on-ink rp-shadow-soft',
                'outline-none transition-[background-color,transform] duration-150 hover:bg-rp-ink/90 active:scale-[0.97]',
                'focus-visible:ring-2 focus-visible:ring-rp-muted focus-visible:ring-offset-2 focus-visible:ring-offset-rp-canvas',
                'disabled:pointer-events-none disabled:opacity-40',
                iconOnly ? 'size-11' : 'min-h-11 gap-2 px-4 text-sm font-medium whitespace-nowrap',
                className
            )}
            {...rest}
        >
            {IconC ? <IconC size={iconOnly ? 20 : 16} aria-hidden /> : null}
            {!iconOnly ? children : null}
        </button>
    );
});
