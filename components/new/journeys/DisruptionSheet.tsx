import React, { useMemo, useState } from 'react';
import type { Carrier, Transport } from '../../../types';
import type { JourneyRecord } from '../../../utils/journeysModel';
import {
    assessPassengerRightsGuidance,
    buildRebookingSeed,
    findDownstreamTripImpacts,
} from '../../../utils/flightDisruptions';
import { getCoordinatesSync } from '../../../services/geocoding';
import { Airplane, ArrowSquareOut, ArrowsClockwise, Suitcase, Warning } from '../../ui/hugeicons';
import { RpCarrierLogo } from '../CarrierLogos';
import { RpChip, RpSection, RpSheet } from '../ui';
import { cn } from '../../../utils/cn';

/**
 * Disruption & Rebooking Management Sheet (`LIVE-03`):
 * Presents cancellation/diversion/major-delay mitigation, preserves original flight records
 * while seeding a linked replacement leg, highlights downstream trip impacts, and displays
 * policy-compliant EU261/UK261/US-DOT informational guidance.
 */

export const DisruptionSheet: React.FC<{
    record: JourneyRecord | null;
    onClose: () => void;
    onAddReplacement: (seed: Partial<Transport>, tripId?: string) => void;
    brandfetchApiKey?: string;
    carriers?: Carrier[];
}> = ({ record, onClose, onAddReplacement, brandfetchApiKey, carriers }) => {
    const [cause, setCause] = useState<'unknown' | 'no' | 'yes'>('unknown');
    const [jurisdiction, setJurisdiction] = useState<'unknown' | 'EU261' | 'UK261' | 'US_DOT'>('unknown');

    const orgCountry = record ? getCoordinatesSync(record.flight.origin)?.countryCode : undefined;
    const dstCountry = record ? getCoordinatesSync(record.flight.destination)?.countryCode : undefined;

    const guidance = useMemo(() => {
        if (!record) return null;
        return assessPassengerRightsGuidance(record.flight, {
            jurisdiction,
            originCountryCode: orgCountry,
            destCountryCode: dstCountry,
            extraordinaryCircumstance: cause,
        });
    }, [record, jurisdiction, orgCountry, dstCountry, cause]);

    const impacts = useMemo(() => {
        if (!record) return [];
        return findDownstreamTripImpacts(record.flight, record.trip);
    }, [record]);

    if (!record || !guidance) return null;
    const f = record.flight;

    return (
        <RpSheet
            open={Boolean(record)}
            onClose={onClose}
            title="Disruption & Rebooking"
            subtitle={`${f.identifier || 'Flight'} · ${f.origin} → ${f.destination}`}
        >
            <div className="flex flex-col gap-4">
                <div className="rounded-rp-tile bg-rp-rust/10 p-4 text-sm text-rp-ink">
                    <div className="flex items-start gap-3">
                        <RpCarrierLogo
                            provider={f.provider}
                            identifier={f.identifier}
                            src={f.logoUrl}
                            brandfetchApiKey={brandfetchApiKey}
                            carriers={carriers}
                            fallback={Airplane}
                            iconClassName="text-rp-rust"
                            size="md"
                            className="mt-0.5 shrink-0"
                        />
                        <div>
                            <p className="flex items-center gap-1.5 font-semibold">
                                <Warning size={16} className="shrink-0 text-rp-rust" aria-hidden />
                                {f.operationalStatus === 'cancelled'
                                    ? 'This flight is marked cancelled'
                                    : f.operationalStatus === 'diverted'
                                        ? `This flight diverted${f.divertedTo ? ` to ${f.divertedTo}` : ''}`
                                        : 'Significant delay or connection disruption'}
                            </p>
                            <p className="mt-1 text-xs text-rp-muted">
                                Logging a replacement flight keeps this disrupted leg intact for travel history, expense records, and refund follow-up.
                            </p>
                        </div>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                        <button
                            type="button"
                            onClick={() => {
                                const seed = buildRebookingSeed(f);
                                const tid = record.trip.id === 'unassigned' || record.trip.id.startsWith('unassigned') ? undefined : record.trip.id;
                                onClose();
                                onAddReplacement(seed, tid);
                            }}
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-ink px-4 text-xs font-medium text-rp-on-ink hover:bg-rp-ink/90"
                        >
                            <ArrowsClockwise size={14} aria-hidden /> Add replacement flight
                        </button>
                    </div>
                </div>

                {impacts.length > 0 ? (
                    <RpSection title={`Downstream trip impact (${impacts.length})`} icon={Suitcase}>
                        <ul className="flex flex-col divide-y divide-rp-line">
                            {impacts.map((imp, idx) => (
                                <li key={`${imp.title}-${idx}`} className="py-2 text-xs">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="font-medium text-rp-ink">{imp.title}</span>
                                        <span className="rp-tabular text-rp-muted">{imp.timeLabel}</span>
                                    </div>
                                    <p className="mt-0.5 text-rp-muted">{imp.note}</p>
                                </li>
                            ))}
                        </ul>
                    </RpSection>
                ) : null}

                <RpSection title="Passenger rights reference">
                    <div className="flex flex-col gap-3 py-1">
                        <div className="flex flex-wrap gap-1.5">
                            {(['unknown', 'EU261', 'UK261', 'US_DOT'] as const).map(j => (
                                <RpChip key={j} selected={jurisdiction === j} onClick={() => setJurisdiction(j)}>
                                    {j === 'unknown' ? 'Auto region' : j.replace('_', ' ')}
                                </RpChip>
                            ))}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                            {(['unknown', 'no', 'yes'] as const).map(c => (
                                <RpChip key={c} selected={cause === c} onClick={() => setCause(c)}>
                                    {c === 'unknown' ? 'Cause unknown' : c === 'no' ? 'Airline-controllable' : 'Weather / ATC'}
                                </RpChip>
                            ))}
                        </div>

                        <div className={cn(
                            'rounded-rp-inset p-3 text-xs',
                            guidance.eligibleStatus === 'restricted_source'
                                ? 'bg-rp-mustard/20 text-rp-ink'
                                : guidance.eligibleStatus === 'informational_potentially_in_scope'
                                    ? 'bg-rp-green/15 text-rp-ink'
                                    : 'bg-rp-inset text-rp-ink'
                        )}>
                            <p className="font-semibold">{guidance.jurisdictionLabel} · {guidance.distanceBandLabel}</p>
                            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-rp-muted">
                                {guidance.reasons.map((r, i) => <li key={i}>{r}</li>)}
                            </ul>
                        </div>

                        <div className="flex flex-col gap-1">
                            {guidance.officialLinks.map(link => (
                                <a
                                    key={link.url}
                                    href={link.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex min-h-9 items-center gap-1.5 text-xs font-medium text-rp-ink underline-offset-4 hover:underline"
                                >
                                    <ArrowSquareOut size={13} aria-hidden /> {link.label}
                                </a>
                            ))}
                        </div>
                        <p className="text-2xs text-rp-muted">{guidance.disclaimer}</p>
                    </div>
                </RpSection>
            </div>
        </RpSheet>
    );
};
