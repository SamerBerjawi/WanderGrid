import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { Trip } from '../../../types';
import { linkedTripItems, visitFromPrompt, visitStatus, type LinkedTripItem, type VisitOutcome } from '../../../backend_files/places/visitCore.mjs';
import { places as api, newVisitId, type VisitRecord } from '../../../services/places';
import { useScope } from '../../../hooks/useScope';
import { isMyTrip } from '../../../utils/scope';
import { todayISO } from '../../../utils/tripsModel';
import { VisitPrompt } from './VisitPrompt';

/**
 * "Did you go?" on a trip's page (WG-04): the trip's items linked to a saved place whose dates are over and that
 * the member has not answered. Shown only to people on the trip, only when there is something to answer.
 */
export const TripVisitPrompts: React.FC<{ trip: Trip }> = ({ trip }) => {
    const { user } = useScope();
    const mine = isMyTrip(trip, user);
    const [visits, setVisits] = useState<VisitRecord[] | null>(null);

    useEffect(() => {
        if (!mine) return;
        let alive = true;
        api.visits().then(v => { if (alive) setVisits(v); }).catch(() => { if (alive) setVisits(null); });
        return () => { alive = false; };
    }, [mine, trip.id]);

    const prompts = useMemo(
        () => (visits && mine ? visitStatus(linkedTripItems([trip], user?.id), visits, todayISO()).prompts : []),
        [visits, mine, trip, user?.id],
    );

    const answer = useCallback(async (item: LinkedTripItem, outcome: VisitOutcome) => {
        try {
            const created = await api.createVisit(visitFromPrompt(item, outcome, { id: newVisitId() }));
            setVisits(prev => [...(prev || []), created]);
        } catch (err) {
            // Answered meanwhile (another tab): reload, which drops the question.
            if ((err as { status?: number }).status === 409) { setVisits(await api.visits()); return; }
            throw err;
        }
    }, []);

    if (!prompts.length) return null;
    return (
        <section aria-labelledby="trip-visit-prompts" className="mb-4 rounded-rp-card bg-rp-surface p-4 rp-shadow-rest sm:p-5">
            <h2 id="trip-visit-prompts" className="text-sm font-semibold text-rp-ink">Did you go?</h2>
            <p className="text-xs text-rp-muted">Saved places on this trip. Your answers go to your own visits.</p>
            <ul className="mt-1">{prompts.map(i => <VisitPrompt key={`${i.tripId}/${i.itemId}`} item={i} showTrip={false} onAnswer={answer} />)}</ul>
        </section>
    );
};
