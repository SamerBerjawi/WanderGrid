import React, { useMemo } from 'react';
import { usePlaces } from '../../../hooks/usePlaces';
import { DiscoverSheet } from './DiscoverSheet';

/**
 * Discover nearby from Trip Studio (WG-06): the same sheet as on the Places tab, around a destination. Loads the
 * places library only while open (saving goes to the member's places, like everywhere else).
 */
const StudioDiscover: React.FC<{ open: boolean; onClose: () => void; lat: number; lon: number; label: string }> = ({ open, onClose, lat, lon, label }) => {
    const data = usePlaces(open, { withTrips: false });
    const center = useMemo(() => ({ lat, lon, label }), [lat, lon, label]);
    return <DiscoverSheet open={open} onClose={onClose} data={data} center={center} />;
};
export default StudioDiscover;
