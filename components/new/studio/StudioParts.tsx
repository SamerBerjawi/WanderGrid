import React, { useState } from 'react';
import type { CategoryId, ClimateMonth, PackImage, PlaceCard, PlaceTrail, Range, SeasonStatus, StudioItemState } from '../../../types/tripStudio';
import { CATEGORIES, commonsPageUrl, commonsThumbUrl } from '../../../backend_files/tripStudio/packCore.mjs';
import { BookmarkSimple, Clock, Flower, Prohibit, Star, Sun, Ticket, ImageSquare as ImageIcon } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';
import { MONTH_NAMES } from '../../../utils/studioDraft';

/** Trip Studio building blocks (docs/TRIP_STUDIO.md). Everything shown comes from a pack; unknown stays "Unknown". */

export const categoryLabel = (c: string) => (CATEGORIES as Record<string, string>)[c] || c;

/** A Commons image with its credit. Images are linked, not copied; one that fails to load leaves a quiet panel. */
export const CommonsImage: React.FC<{ image: PackImage | null; width: number; alt: string; className?: string; credit?: boolean }> = ({ image, width, alt, className, credit = false }) => {
    const [failed, setFailed] = useState(false);
    if (!image || failed) {
        return (
            <div className={cn('flex items-center justify-center bg-rp-inset text-rp-muted', className)} aria-hidden>
                <ImageIcon size={24} />
            </div>
        );
    }
    return (
        <figure className={cn('relative overflow-hidden bg-rp-inset', className)}>
            <img src={commonsThumbUrl(image.file, width)} alt={alt} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="size-full object-cover" />
            {credit ? (
                <figcaption className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent px-3 pt-6 pb-2 text-2xs text-white">
                    <a href={commonsPageUrl(image.file)} target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:underline">
                        {image.author ? `${image.author} · ` : ''}{image.license} · Wikimedia Commons
                    </a>
                </figcaption>
            ) : null}
        </figure>
    );
};

export const imageCreditText = (image: PackImage | null) => (image ? `Photo: ${image.author ? `${image.author}, ` : ''}${image.license}, via Wikimedia Commons` : '');

const STATUS_TONE: Record<SeasonStatus, string> = {
    in: 'bg-rp-green text-rp-paper',
    edge: 'bg-rp-mustard text-rp-on-mustard',
    out: 'bg-rp-inset text-rp-muted',
    unknown: 'bg-rp-inset text-rp-muted',
};
const STATUS_WORD: Record<SeasonStatus, string> = { in: 'In season', edge: 'Maybe', out: 'Out of season', unknown: 'Dates unknown' };

/** A season mark: green when it is on, mustard when it may be (natural seasons move), muted otherwise. */
export const SeasonChip: React.FC<{ status: SeasonStatus; label: string; title?: string }> = ({ status, label, title }) => (
    <span title={title} className={cn('inline-flex h-6 max-w-full items-center gap-1 rounded-full px-2.5 text-xs font-medium', STATUS_TONE[status])}>
        <Flower size={12} aria-hidden className="shrink-0" />
        <span className="truncate">{label}</span>
        <span className="sr-only">: {STATUS_WORD[status]}</span>
    </span>
);
export const seasonWord = (s: SeasonStatus) => STATUS_WORD[s];

export const Tag: React.FC<{ children: React.ReactNode; tone?: 'inset' | 'ink' | 'green' | 'mustard' | 'rust' }> = ({ children, tone = 'inset' }) => (
    <span className={cn('inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium',
        tone === 'ink' ? 'bg-rp-ink text-rp-on-ink' : tone === 'green' ? 'bg-rp-green text-rp-paper' : tone === 'mustard' ? 'bg-rp-mustard text-rp-on-mustard' : tone === 'rust' ? 'bg-rp-rust text-rp-paper' : 'bg-rp-inset text-rp-ink')}>
        {children}
    </span>
);

/** "1-2 h", "45 min", "2-3 days". The pack's range; "about" when it is an editor's estimate. */
export const formatDuration = (r: Range | null | undefined) => {
    if (!r) return null;
    const fmt = (m: number) => (m >= 1440 ? `${Math.round(m / 144) / 10} d` : m >= 60 ? `${Math.round(m / 6) / 10} h` : `${m} min`);
    return r.min === r.max ? fmt(r.typical) : `${fmt(r.min)}–${fmt(r.max)}`;
};

export const PRIORITY_LABEL: Record<string, string> = { iconic: 'Iconic', highlight: 'Highlight', standard: '', 'hidden-gem': 'Hidden gem' };
export const SETTING_LABEL: Record<string, string> = { indoor: 'Indoors', outdoor: 'Outdoors', mixed: 'In and out' };
export const BOOKING_LABEL: Record<string, string> = {
    required: 'Booking required', 'required-timed': 'Timed tickets', 'required-dated': 'Book a date', recommended: 'Booking advised', none: 'No booking',
};
export const TRAIL_DIFFICULTY_LABEL: Record<string, string> = {
    easy: 'Easy',
    moderate: 'Moderate',
    challenging: 'Challenging',
    alpine: 'Alpine',
};
export const TRAIL_ROUTE_LABEL: Record<string, string> = {
    loop: 'Loop',
    'out-and-back': 'Out and back',
    'point-to-point': 'Point to point',
};
export const formatTrailSummary = (trail: PlaceTrail | null | undefined) => {
    if (!trail) return null;
    const parts = [
        trail.distanceKm != null ? `${trail.distanceKm} km` : null,
        trail.ascentM != null ? `+${trail.ascentM.toLocaleString()} m` : null,
        trail.elevationM != null && trail.distanceKm == null ? `${trail.elevationM.toLocaleString()} m` : null,
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : null;
};

const STATE_BTN: { state: StudioItemState; label: string; icon: typeof Star; on: string }[] = [
    { state: 'must', label: 'Must do', icon: Star, on: 'bg-rp-mustard text-rp-on-mustard' },
    { state: 'saved', label: 'Save', icon: BookmarkSimple, on: 'bg-rp-ink text-rp-on-ink' },
    { state: 'skip', label: 'Skip', icon: Prohibit, on: 'bg-rp-rust text-rp-paper' },
];

/** Must do / Save / Skip. Pressing the chosen one again clears it. */
export const StateButtons: React.FC<{ value: StudioItemState | null; onChange: (s: StudioItemState) => void; name: string; compact?: boolean }> = ({ value, onChange, name, compact }) => (
    <div role="group" aria-label={`Your choice for ${name}`} className="flex items-center gap-1.5">
        {STATE_BTN.map(b => {
            const on = value === b.state;
            return (
                <button
                    key={b.state}
                    type="button"
                    aria-pressed={on}
                    aria-label={compact ? `${b.label}: ${name}` : undefined}
                    title={compact ? b.label : undefined}
                    onClick={e => { e.stopPropagation(); onChange(b.state); }}
                    className={cn('inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-rp-muted',
                        compact ? 'px-0' : 'px-3.5', on ? b.on : 'bg-rp-inset text-rp-ink hover:bg-rp-line')}
                >
                    <b.icon size={16} aria-hidden />
                    {compact ? null : b.label}
                </button>
            );
        })}
    </div>
);

/** A place in the explorer grid. */
export const PlaceTile: React.FC<{ place: PlaceCard; state: StudioItemState | null; onOpen: () => void; onState: (s: StudioItemState) => void }> = ({ place, state, onOpen, onState }) => {
    const dur = formatDuration(place.duration);
    const trailText = formatTrailSummary(place.trail);
    return (
        <article className={cn('flex flex-col overflow-hidden rounded-rp-tile bg-rp-surface rp-shadow-rest', state === 'skip' && 'opacity-60')}>
            <button type="button" onClick={onOpen} className="group flex flex-1 flex-col text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-rp-muted">
                <CommonsImage image={place.image} width={480} alt="" className="aspect-[2/1] w-full sm:aspect-[16/10]" />
                <div className="flex flex-1 flex-col gap-2 p-4">
                    <div className="flex flex-wrap items-center gap-1.5">
                        {place.priority !== 'standard' ? <Tag tone={place.priority === 'iconic' ? 'ink' : place.priority === 'hidden-gem' ? 'green' : 'inset'}>{PRIORITY_LABEL[place.priority]}</Tag> : null}
                        {place.trail?.difficulty ? <Tag tone={place.trail.difficulty === 'alpine' || place.trail.difficulty === 'challenging' ? 'mustard' : 'green'}>{TRAIL_DIFFICULTY_LABEL[place.trail.difficulty] || place.trail.difficulty}</Tag> : null}
                        {place.kind === 'event' ? <Tag><Ticket size={12} aria-hidden />Event</Tag> : null}
                        {place.kind === 'experience' ? <Tag><Sun size={12} aria-hidden />Experience</Tag> : null}
                        {place.fit ? <SeasonChip status={place.fit.status} label={place.fit.label} title={place.fit.reason} /> : null}
                    </div>
                    <h3 className="text-base font-medium leading-snug text-rp-ink group-hover:underline group-hover:decoration-rp-line group-hover:underline-offset-4">{place.name}</h3>
                    <p className="line-clamp-3 text-sm text-rp-muted">{place.summary}</p>
                    <p className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs text-rp-muted">
                        {dur ? <span className="inline-flex items-center gap-1"><Clock size={12} aria-hidden />{dur}</span> : null}
                        {trailText ? <span className="rp-tabular">{trailText}</span> : null}
                        {place.setting ? <span>{SETTING_LABEL[place.setting]}</span> : null}
                        {place.booking ? <span>{BOOKING_LABEL[place.booking]}</span> : null}
                        <span>{place.categories.slice(0, 2).map(categoryLabel).join(' · ')}</span>
                    </p>
                </div>
            </button>
            <div className="flex items-center justify-end border-t border-rp-line/60 px-3 py-2">
                <StateButtons value={state} onChange={onState} name={place.name} compact />
            </div>
        </article>
    );
};

/** Month chips for the brief: Any time, then January to December. */
export const MonthPicker: React.FC<{ month: number | undefined; onChange: (m: number | undefined) => void }> = ({ month, onChange }) => (
    <div role="group" aria-label="When are you going?" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
        <button type="button" aria-pressed={!month} onClick={() => onChange(undefined)} className={cn('min-h-11 shrink-0 rounded-full px-4 text-sm font-medium', !month ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-surface text-rp-ink rp-shadow-soft hover:bg-rp-inset')}>Any time</button>
        {MONTH_NAMES.map((name, i) => (
            <button key={name} type="button" aria-pressed={month === i + 1} aria-label={name} onClick={() => onChange(i + 1)}
                className={cn('min-h-11 shrink-0 rounded-full px-3.5 text-sm font-medium', month === i + 1 ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-surface text-rp-ink rp-shadow-soft hover:bg-rp-inset')}>
                {name.slice(0, 3)}
            </button>
        ))}
    </div>
);

/** "14° / 6°, 120 mm" for a climate month, with its period. */
export const climateLine = (c: ClimateMonth | null | undefined) => (c ? `${Math.round(c.tmax)}° / ${Math.round(c.tmin)}° · ${Math.round(c.precip)} mm` : null);

export const isCategory = (c: string): c is CategoryId => c in CATEGORIES;
