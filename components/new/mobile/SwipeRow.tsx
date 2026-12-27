import React, { useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import type { Icon } from '../../ui/hugeicons';
import { useIsMobile } from '../ui';
import { cn } from '../../../utils/cn';
import { haptic } from '../../../services/nativeBridge';

/**
 * Native iOS-style swipe-to-reveal trailing row actions, active strictly on phones (`<768px`).
 * On desktop/tablet (`>=768px`), renders `children` directly with zero extra DOM wrapper.
 */

export interface SwipeAction {
    id: string;
    label: string;
    icon: Icon;
    tone?: 'neutral' | 'primary' | 'danger';
    onSelect: () => void;
}

const ACTION_WIDTH = 72;

const TONE_CLASS: Record<NonNullable<SwipeAction['tone']>, string> = {
    neutral: 'bg-rp-inset text-rp-ink',
    primary: 'bg-rp-ink text-rp-on-ink',
    danger: 'bg-rp-rust text-rp-paper',
};

export const SwipeRow: React.FC<{
    actions: SwipeAction[];
    disabled?: boolean;
    className?: string;
    children: React.ReactNode;
}> = ({ actions, disabled, className, children }) => {
    const mobile = useIsMobile();
    const reduce = useReducedMotion();
    const [offset, setOffset] = useState(0);
    const [dragging, setDragging] = useState(false);
    const [open, setOpen] = useState(false);
    const dragRef = useRef<{
        startX: number;
        startY: number;
        baseOffset: number;
        axis: 'x' | 'y' | null;
        moved: boolean;
    } | null>(null);

    if (!mobile || disabled || actions.length === 0) {
        return <>{children}</>;
    }

    const trayWidth = actions.length * ACTION_WIDTH;

    const close = () => {
        setOpen(false);
        setOffset(0);
    };

    const onTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
        if (e.touches.length !== 1) return;
        const touch = e.touches[0];
        dragRef.current = {
            startX: touch.clientX,
            startY: touch.clientY,
            baseOffset: open ? -trayWidth : 0,
            axis: null,
            moved: false,
        };
    };

    const onTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
        const d = dragRef.current;
        if (!d || e.touches.length !== 1) return;
        const touch = e.touches[0];
        const dx = touch.clientX - d.startX;
        const dy = touch.clientY - d.startY;
        if (!d.axis) {
            if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.25) {
                d.axis = 'x';
                setDragging(true);
            } else if (Math.abs(dy) > 8) {
                d.axis = 'y';
                return;
            } else {
                return;
            }
        }
        if (d.axis !== 'x') return;
        d.moved = true;
        const next = Math.max(-trayWidth, Math.min(0, d.baseOffset + dx));
        setOffset(next);
    };

    const finish = () => {
        const d = dragRef.current;
        dragRef.current = null;
        if (!d || d.axis !== 'x') {
            setDragging(false);
            return;
        }
        setDragging(false);
        if (offset < -trayWidth * 0.4) {
            if (!open) haptic('light');
            setOpen(true);
            setOffset(-trayWidth);
        } else {
            close();
        }
    };

    const onClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
        if (open) {
            e.preventDefault();
            e.stopPropagation();
            close();
        }
    };

    const trayVisible = open || dragging || offset < 0;

    return (
        <div className={cn('relative overflow-hidden', className)}>
            <div
                aria-hidden={!open}
                className={cn(
                    'absolute inset-y-0 right-0 flex items-stretch',
                    !trayVisible && 'pointer-events-none invisible'
                )}
                style={{ width: trayWidth }}
            >
                {actions.map(action => (
                    <button
                        key={action.id}
                        type="button"
                        tabIndex={open ? 0 : -1}
                        onClick={() => {
                            haptic(action.tone === 'danger' ? 'medium' : 'light');
                            close();
                            action.onSelect();
                        }}
                        className={cn(
                            'flex flex-col items-center justify-center gap-1 text-2xs font-semibold outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-rp-muted',
                            TONE_CLASS[action.tone ?? 'neutral']
                        )}
                        style={{ width: ACTION_WIDTH }}
                    >
                        <action.icon size={18} aria-hidden />
                        <span className="truncate px-1">{action.label}</span>
                    </button>
                ))}
            </div>
            <div
                onTouchStart={onTouchStart}
                onTouchMove={onTouchMove}
                onTouchEnd={finish}
                onTouchCancel={finish}
                onClickCapture={onClickCapture}
                className={cn('relative z-raised', !dragging && !reduce && 'transition-transform duration-200 ease-out')}
                style={{ transform: `translate3d(${offset}px, 0, 0)` }}
            >
                {children}
            </div>
        </div>
    );
};
