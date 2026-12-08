import React from 'react';
import { TripMenu } from '../trips/TripMenu';
import { BookingTicket, CalendarBlank, Copy, Export } from '../../ui/hugeicons';
import { exportJourneys } from './JourneyTransfer';
import { flightsToText } from '../../../utils/flightShare';
import { errorMessage, toast } from '../../../services/toast';
import type { JourneyRecord } from '../../../utils/journeysModel';

/**
 * Safe Sharing & Calendar Export (`SHARE-01`):
 * Defaults plain copy & device share to PNR/seat-redacted text, while offering an explicit
 * "Copy with booking ref" option for private family/co-traveler messages alongside .ics export.
 */
export const ShareMenu: React.FC<{ records: JourneyRecord[]; name?: string; className?: string }> = ({ records, name = 'flight', className }) => {
    const safeText = () => flightsToText(records, { includePrivate: false });
    const fullText = () => flightsToText(records, { includePrivate: true });
    const items = [
        { id: 'copy-safe', label: 'Copy safe summary', icon: Copy, onSelect: () => { void navigator.clipboard.writeText(safeText()).then(() => toast.success('Safe summary copied (PNR omitted)')).catch(() => toast.error("Couldn't copy. Select and copy it by hand.")); } },
        { id: 'copy-full', label: 'Copy with booking ref', icon: BookingTicket, onSelect: () => { void navigator.clipboard.writeText(fullText()).then(() => toast.success('Full itinerary copied')).catch(() => toast.error("Couldn't copy. Select and copy it by hand.")); } },
        { id: 'ics', label: 'Add to calendar (.ics)', icon: CalendarBlank, onSelect: () => { void exportJourneys(records, 'ics', `wandergrid-${name}`).then(() => toast.success('Calendar file downloaded')).catch(e => toast.error(errorMessage(e, "The calendar file didn't download."))); } },
        ...(typeof navigator !== 'undefined' && 'share' in navigator
            ? [{ id: 'share', label: 'Share…', icon: Export, onSelect: () => { void navigator.share({ title: records.length > 1 ? 'Itinerary' : 'Flight', text: safeText() }).catch(() => undefined); } }]
            : []),
    ];
    return <TripMenu label="Share" pill={{ label: 'Share', icon: Export }} items={items} triggerClassName={className} />;
};
