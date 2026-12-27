import React from 'react';
import { Airplane, CalendarBlank, Export, Plus, Sparkle, Suitcase } from '../../ui/hugeicons';
import type { HomeHeroState } from '../../../utils/homeHero';
import { openPage } from '../../../utils/appNavigation';
import { PATHS } from '../../../utils/routes';

export interface ContextHeroProps {
    state: HomeHeroState;
    reviewEnabled: boolean;
    onOpenTrip: (tripId: string) => void;
    onShareOverview: () => void;
    onShareTrip: (tripId: string) => void;
    onOpenReview: () => void;
}

/**
 * Context-aware Home hero that adapts to the member's real travel state:
 * - Travel Day: one-tap Live Travel access + today's flight summary
 * - Pre-Trip (<=30 days): countdown anticipation card with quick Share
 * - Between Trips: storytelling summary + optional next far-out trip & Year in Review
 */
export const ContextHero: React.FC<ContextHeroProps> = ({
    state,
    reviewEnabled,
    onOpenTrip,
    onShareOverview,
    onShareTrip,
    onOpenReview,
}) => {
    if (state.kind === 'empty') return null;

    if (state.kind === 'travel-day') {
        const leg = state.flightToday;
        return (
            <section aria-label="Active travel day" className="flex flex-col gap-2.5">
                {state.trips.map(({ trip, day }) => (
                    <div key={trip.id} className="flex flex-wrap items-center justify-between gap-3 rounded-rp-card bg-rp-green p-4 text-rp-paper rp-shadow-rest sm:px-6 sm:py-5">
                        <div className="min-w-0">
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider opacity-85">
                                <span className="size-2 rounded-full bg-rp-paper" aria-hidden />
                                Day {day} of your trip
                            </span>
                            <p className="mt-0.5 text-xl font-semibold leading-tight tracking-tight sm:text-2xl">{trip.name}</p>
                            {leg?.origin && leg?.destination ? (
                                <p className="rp-tabular mt-1 inline-flex items-center gap-1.5 text-xs opacity-90">
                                    <Airplane size={13} aria-hidden />
                                    <span>{leg.origin} → {leg.destination}</span>
                                    {leg.time ? <span>· {leg.time}</span> : null}
                                    {leg.code ? <span>· {leg.code}</span> : null}
                                </p>
                            ) : null}
                        </div>
                        <button
                            type="button"
                            onClick={() => openPage(PATHS.travel(trip.id))}
                            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-paper px-5 text-sm font-medium text-rp-green outline-none transition-transform duration-100 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-rp-paper focus-visible:ring-offset-2 focus-visible:ring-offset-rp-green"
                        >
                            Open today<span className="sr-only"> for {trip.name}</span>
                        </button>
                    </div>
                ))}

                {state.trips.length === 0 && leg?.origin && leg?.destination ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-rp-card bg-rp-green p-4 text-rp-paper rp-shadow-rest sm:px-6 sm:py-5">
                        <div className="min-w-0">
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider opacity-85">
                                <Airplane size={13} aria-hidden />
                                Flight today
                            </span>
                            <p className="rp-tabular mt-0.5 text-xl font-semibold leading-tight tracking-tight sm:text-2xl">
                                {leg.origin} → {leg.destination}
                            </p>
                            <p className="rp-tabular mt-1 text-xs opacity-90">
                                {[leg.provider, leg.code, leg.time].filter(Boolean).join(' · ')}
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => openPage(PATHS.flights)}
                            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-paper px-5 text-sm font-medium text-rp-green outline-none transition-transform duration-100 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-rp-paper focus-visible:ring-offset-2 focus-visible:ring-offset-rp-green"
                        >
                            Open flights
                        </button>
                    </div>
                ) : null}
            </section>
        );
    }

    if (state.kind === 'pre-trip') {
        const countdownLabel = state.daysUntil === 0
            ? 'Departs today'
            : state.daysUntil === 1
                ? 'Tomorrow'
                : `In ${state.daysUntil} days`;
        return (
            <section
                aria-label="Upcoming departure"
                className="flex flex-col justify-between gap-4 rounded-rp-card bg-rp-ink p-5 text-rp-on-ink rp-shadow-rest sm:flex-row sm:items-end sm:p-6"
            >
                <div className="min-w-0">
                    <span className="rp-tabular inline-flex items-center gap-1.5 rounded-full bg-rp-on-ink/15 px-3 py-1 text-xs font-semibold">
                        <CalendarBlank size={13} aria-hidden />
                        {countdownLabel}
                    </span>
                    <h2 className="mt-2.5 text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">{state.trip.name}</h2>
                    <p className="mt-1 text-sm opacity-80">
                        {[state.destination, state.dateRange].filter(Boolean).join(' · ')}
                    </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                        type="button"
                        onClick={() => onShareTrip(state.trip.id)}
                        aria-label={`Share ${state.trip.name}`}
                        className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-on-ink/15 px-4 text-sm font-medium text-rp-on-ink outline-none transition-colors hover:bg-rp-on-ink/25 focus-visible:ring-2 focus-visible:ring-rp-on-ink"
                    >
                        <Export size={16} aria-hidden />
                        <span className="hidden sm:inline">Share</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => onOpenTrip(state.trip.id)}
                        className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-on-ink px-5 text-sm font-medium text-rp-ink outline-none transition-transform duration-100 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-rp-on-ink focus-visible:ring-offset-2 focus-visible:ring-offset-rp-ink"
                    >
                        <Suitcase size={16} aria-hidden />
                        Open trip
                    </button>
                </div>
            </section>
        );
    }

    return (
        <section
            aria-label="Travel story"
            className="flex flex-col justify-between gap-4 rounded-rp-card bg-rp-surface p-5 rp-shadow-rest sm:flex-row sm:items-end sm:p-6"
        >
            <div className="min-w-0">
                <span className="text-xs font-semibold uppercase tracking-wider text-rp-muted">
                    Your journey so far
                </span>
                <h2 className="mt-1.5 text-xl font-semibold leading-snug tracking-tight text-rp-ink sm:text-2xl">
                    {state.storyLine}
                </h2>
                {state.nextTrip ? (
                    <button
                        type="button"
                        onClick={() => onOpenTrip(state.nextTrip!.trip.id)}
                        className="rp-tabular mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-full bg-rp-inset px-3 text-xs font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted"
                    >
                        <Suitcase size={13} aria-hidden />
                        Next: {state.nextTrip.trip.name} in {state.nextTrip.daysUntil}d
                    </button>
                ) : null}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                    type="button"
                    onClick={onShareOverview}
                    className="inline-flex min-h-11 items-center gap-2 rounded-full border border-rp-line bg-rp-inset/60 px-4 text-sm font-medium text-rp-ink outline-none transition-colors hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                >
                    <Export size={16} aria-hidden />
                    Share card
                </button>
                {reviewEnabled ? (
                    <button
                        type="button"
                        onClick={onOpenReview}
                        className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink outline-none transition-transform duration-100 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-rp-muted"
                    >
                        <Sparkle size={16} aria-hidden />
                        Year in review
                    </button>
                ) : (
                    <button
                        type="button"
                        onClick={() => openPage('/trips?new=1')}
                        className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink outline-none transition-transform duration-100 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-rp-muted"
                    >
                        <Plus size={16} aria-hidden />
                        Plan a trip
                    </button>
                )}
            </div>
        </section>
    );
};
