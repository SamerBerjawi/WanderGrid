import React from 'react';
import { usePlaces } from '../../../hooks/usePlaces';
import { DiscoverSheet, type DiscoverArea } from '../places/DiscoverSheet';

/**
 * Discover in a map view or along a route from the Map page (WG-07): the same sheet as Discover nearby, with every
 * source. Loads the places library (and trips, for "add to a trip day") only while open.
 */
const MapAreaDiscover: React.FC<{ area: DiscoverArea | null; onClose: () => void }> = ({ area, onClose }) => {
    const data = usePlaces(area !== null);
    return <DiscoverSheet open={area !== null} onClose={onClose} data={data} center={null} area={area} />;
};
export default MapAreaDiscover;
