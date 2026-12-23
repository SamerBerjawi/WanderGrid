import React, { useEffect, useRef } from 'react';
import { MagnifyingGlass, X } from '../ui/hugeicons';
import { Toolbar, type DockTool } from '../kokonutui/tool-dock';
import { TripMenu, type TripMenuItem } from './trips/TripMenu';
import { cn } from '../../utils/cn';
import { RpIconButton, useIsMobile } from './ui';

/**
 * The tool bar of a New page (UI_UX_DESIGN_REFERENCE.md §2.2): on desktop/tablet (`>=768px`) the Tool
 * Dock laid flat in the page's header row; on phones (`<768px`) a compact mode switcher, Search toggle,
 * and labeled Action Sheet menu (so docks never clip past 375px edges or show mystery-meat icons).
 */

export interface PageSearch {
    open: boolean;
    query: string;
    onQueryChange: (query: string) => void;
    onClose: () => void;
    label: string;
    placeholder: string;
}

/** Width of the dock for n tools (44px buttons, 8px gaps and padding) plus a divider's width. */
const dockWidth = (tools: DockTool[]) =>
    tools.length * 44 + (tools.length - 1) * 8 + 16 + tools.filter(t => t.dividerBefore).length * 9 + 2;

export const RpPageToolbar: React.FC<{
    tools: DockTool[];
    value?: string;
    onValueChange?: (id: string) => void;
    ariaLabel: string;
    search?: PageSearch;
    /** A wrapping strip for action-only tools when a fixed dock will not fit. */
    wrapActions?: boolean;
    className?: string;
}> = ({ tools, value, onValueChange, ariaLabel, search, wrapActions, className }) => {
    const mobile = useIsMobile();
    const inputRef = useRef<HTMLInputElement>(null);
    useEffect(() => { if (search?.open) inputRef.current?.focus(); }, [search?.open]);

    if (mobile) {
        const modeTools = tools.filter(t => !t.action);
        const searchTool = search ? tools.find(t => t.id === 'search') : undefined;
        const actionTools = tools.filter(t => Boolean(t.action) && t.id !== 'search');
        const menuItems: TripMenuItem[] = actionTools.map(t => ({
            id: t.id,
            label: t.label,
            icon: t.icon as TripMenuItem['icon'],
            separated: Boolean(t.dividerBefore),
            onSelect: () => t.action?.(),
        }));

        return (
            <div className={cn('flex w-full min-w-0 flex-col gap-2', className)}>
                {search?.open ? (
                    <div className="flex w-full min-w-0 items-center gap-2">
                        <label className="relative flex min-w-0 flex-1 items-center">
                            <span className="sr-only">{search.label}</span>
                            <MagnifyingGlass size={16} className="pointer-events-none absolute left-3.5 text-rp-muted" aria-hidden />
                            <input
                                ref={inputRef}
                                type="search"
                                value={search.query}
                                onChange={e => search.onQueryChange(e.target.value)}
                                onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); search.onQueryChange(''); search.onClose(); } }}
                                placeholder={search.placeholder}
                                className="min-h-11 w-full rounded-rp-inset bg-rp-surface pr-10 pl-10 text-base text-rp-ink outline-none rp-shadow-soft placeholder:text-rp-muted focus-visible:ring-2 focus-visible:ring-rp-muted [&::-webkit-search-cancel-button]:hidden"
                            />
                            {search.query ? (
                                <button
                                    type="button"
                                    aria-label="Clear search"
                                    onClick={() => search.onQueryChange('')}
                                    className="absolute right-0 flex size-11 items-center justify-center rounded-full text-rp-muted hover:text-rp-ink"
                                >
                                    <X size={16} />
                                </button>
                            ) : null}
                        </label>
                        <button
                            type="button"
                            onClick={() => { search.onQueryChange(''); search.onClose(); }}
                            className="inline-flex min-h-11 shrink-0 items-center rounded-full px-2 text-[15px] font-medium text-rp-ink outline-none active:opacity-60 focus-visible:ring-2 focus-visible:ring-rp-muted"
                        >
                            Cancel
                        </button>
                    </div>
                ) : null}
                {modeTools.length > 0 || (search && !search.open && searchTool) || actionTools.length > 0 ? (
                    <div role="group" aria-label={ariaLabel} className="flex w-full min-w-0 items-center gap-2">
                        {modeTools.length > 0 ? (
                            <div className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-rp-surface p-1 rp-shadow-soft">
                                {modeTools.map(({ id, label, icon: ToolIcon }) => {
                                    const active = value === id;
                                    return (
                                        <RpIconButton
                                            key={id}
                                            label={label}
                                            tone="ghost"
                                            pressed={active}
                                            onClick={() => onValueChange?.(id)}
                                            className={cn(active && 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink')}
                                        >
                                            <ToolIcon className="size-5" aria-hidden />
                                        </RpIconButton>
                                    );
                                })}
                            </div>
                        ) : null}
                        <div className="ml-auto flex shrink-0 items-center gap-2">
                            {search && !search.open && searchTool ? (
                                <RpIconButton
                                    label={search.label}
                                    tone="surface"
                                    onClick={() => searchTool.action?.()}
                                >
                                    <MagnifyingGlass size={18} aria-hidden />
                                </RpIconButton>
                            ) : null}
                            {actionTools.length <= 2 ? (
                                actionTools.map(({ id, label, icon: ToolIcon, action }) => (
                                    <RpIconButton key={id} label={label} tone="surface" onClick={action}>
                                        <ToolIcon className="size-5" aria-hidden />
                                    </RpIconButton>
                                ))
                            ) : (
                                <TripMenu
                                    label={ariaLabel}
                                    items={menuItems}
                                    triggerClassName="bg-rp-surface rp-shadow-soft hover:bg-rp-inset"
                                />
                            )}
                        </div>
                    </div>
                ) : null}
            </div>
        );
    }

    return (
        <div className={cn('flex min-w-0 flex-wrap items-center gap-x-2', className)}>
            {search?.open ? (
                <label className="relative order-last flex min-w-0 basis-full items-center pb-2 sm:order-none sm:w-64 sm:basis-auto sm:pb-0">
                    <span className="sr-only">{search.label}</span>
                    <MagnifyingGlass size={16} className="pointer-events-none absolute left-4 text-rp-muted" aria-hidden />
                    <input
                        ref={inputRef}
                        type="search"
                        value={search.query}
                        onChange={e => search.onQueryChange(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); search.onQueryChange(''); search.onClose(); } }}
                        placeholder={search.placeholder}
                        className="min-h-11 w-full rounded-full bg-rp-surface pr-10 pl-10 text-sm text-rp-ink outline-none rp-shadow-soft placeholder:text-rp-muted focus-visible:ring-2 focus-visible:ring-rp-muted [&::-webkit-search-cancel-button]:hidden"
                    />
                    <button
                        type="button"
                        aria-label="Close search"
                        onClick={() => { search.onQueryChange(''); search.onClose(); }}
                        className="absolute right-0 flex size-11 items-center justify-center rounded-full text-rp-muted hover:text-rp-ink"
                    >
                        <X size={16} />
                    </button>
                </label>
            ) : null}
            {wrapActions ? (
                <div role="group" aria-label={ariaLabel} className="flex max-w-full flex-wrap justify-center gap-0.5 rounded-rp-card bg-rp-surface p-1 rp-shadow-rest">
                    {tools.map(({ id, label, icon: ToolIcon, action }) => (
                        <RpIconButton key={id} label={label} tone="ghost" onClick={action}>
                            <ToolIcon className="size-5" aria-hidden />
                        </RpIconButton>
                    ))}
                </div>
            ) : (
            <div className="relative h-[72px] shrink-0" style={{ width: dockWidth(tools) + 8 }}>
                <Toolbar
                    key={tools.map(t => t.id).join('|')}
                    tools={tools}
                    value={value}
                    onValueChange={onValueChange}
                    tone="surface"
                    defaultEdge="top"
                    fixed
                    shortcuts="off"
                    ariaLabel={ariaLabel}
                    className="pointer-events-none absolute inset-0 overflow-visible"
                    dockClassName="pointer-events-auto"
                >
                    <span />
                </Toolbar>
            </div>
            )}
        </div>
    );
};
