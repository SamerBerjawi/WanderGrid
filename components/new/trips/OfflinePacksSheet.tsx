import React, { useEffect, useState } from 'react';
import type { PackMeta } from '../../../utils/offlinePack';
import { TILE_BYTES_ESTIMATE, describeAge, describeBytes, describePack, packHealth } from '../../../utils/offlinePack';
import { openPage } from '../../../utils/appNavigation';
import { PATHS } from '../../../utils/routes';
import { checkReadiness, getPack, resumeTiles, storageSummary, type Readiness } from '../../../services/offlinePack';
import { formatDateRange } from '../../../utils/formatters';
import { errorMessage, toast } from '../../../services/toast';
import { ArrowUpRight, ArrowsClockwise, CheckCircle, DownloadSimple, Trash, Warning } from '../../ui/hugeicons';
import { RpEmpty, RpSheet } from '../ui';
import { cn } from '../../../utils/cn';

/**
 * The trips saved for offline (WG-15): open one to read it without a connection (the same details view, read-only),
 * check that it is ready, update it from the live trip while online, finish an interrupted map download, or remove
 * it. Each copy says what it holds, how big it is, how far its map reaches and whether anything is missing.
 */

const pill = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full px-4 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-40';

const readinessText = (r: Readiness): string => {
    if (!r.intact) return 'The copy is damaged: update it while online, or remove it.';
    const map = r.tilesWanted === 0 ? 'no map tiles were saved'
        : r.tilesOnDevice === null ? "this browser can't say which map tiles it kept"
        : `${r.tilesOnDevice} of ${r.tilesWanted} map tiles are on this device`;
    return `Ready: the trip reads back whole, ${r.places} ${r.places === 1 ? 'place' : 'places'} and ${r.answers} ${r.answers === 1 ? 'answer' : 'answers'} are kept, ${map}.`;
};

const PackRow: React.FC<{ memberId: string; p: PackMeta; online: boolean; canUpdate: boolean; onOpen: () => void; onUpdate: () => void; onRemove: () => void }> = ({ memberId, p, online, canUpdate, onOpen, onUpdate, onRemove }) => {
    const [ready, setReady] = useState<Readiness | null>(null);
    const [progress, setProgress] = useState<string | null>(null);
    const snap = p.damaged ? null : getPack(memberId, p.tripId);
    const health = packHealth(p);
    const cov = p.coverage;
    const missing = health.failures.filter(f => f !== 'map').map(f => (f === 'places' ? 'saved places' : f === 'files' ? 'ticket files' : 'your visit answers'));
    const resume = async () => {
        setProgress('Fetching map tiles…');
        try {
            const meta = await resumeTiles(memberId, p.tripId, (done, total) => setProgress(`Fetching map tiles… ${done} of ${total}`));
            if (meta) toast.success(`${meta.coverage?.kept ?? meta.tiles} map tiles kept for ${p.name}`);
            else toast.error('The map could not be fetched. Try again when the connection is better.');
        } catch (e) { toast.error(errorMessage(e, 'The map could not be fetched.')); }
        finally { setProgress(null); }
    };
    return (
        <li className="flex flex-col gap-3 rounded-rp-tile bg-rp-inset px-4 py-3" aria-label={p.name}>
            <div className="flex flex-col gap-0.5">
                <span className="truncate text-base font-medium text-rp-ink">{p.name}</span>
                <span className="rp-tabular text-xs text-rp-muted">{formatDateRange(p.startDate, p.endDate)}</span>
                <span className="text-xs text-rp-muted">
                    {snap ? describePack(snap.trip) : p.damaged ? 'Copy damaged' : 'Copy missing'}{p.places ? ` · ${p.places} ${p.places === 1 ? 'place' : 'places'}` : ''} · saved {describeAge(p.savedAt)}
                </span>
                <span className="rp-tabular text-xs text-rp-muted">
                    About {describeBytes(p.bytes || 0)} for the trip
                    {cov ? ` · map zoom ${cov.minZoom}–${cov.maxZoom} around the trip's places, ${cov.kept} tiles (about ${describeBytes(cov.kept * TILE_BYTES_ESTIMATE)})` : p.tiles ? ` · ${p.tiles} map tiles` : ' · no map saved'}
                </span>
            </div>
            {p.damaged ? (
                <p role="alert" className="flex items-start gap-2 text-sm text-rp-rust"><Warning size={16} className="mt-0.5 shrink-0" aria-hidden />This copy is damaged and is not used. Update it while online, or remove it.</p>
            ) : null}
            {cov && !health.mapComplete ? (
                <p className="flex items-start gap-2 text-sm text-rp-ink"><Warning size={16} className="mt-0.5 shrink-0 text-rp-ochre" aria-hidden />The map download stopped at {cov.kept} of {cov.wanted} tiles: some of the area is blank offline.</p>
            ) : null}
            {missing.length ? <p className="text-sm text-rp-muted">Not kept this time: {missing.join(' and ')}. Update while online to add them.</p> : null}
            {health.stale && !p.damaged ? <p className="text-sm text-rp-muted">Saved over a week ago. Update it while online so it matches the trip.</p> : null}
            {ready ? <p role="status" className="flex items-start gap-2 text-sm text-rp-ink">{ready.intact ? <CheckCircle size={16} className="mt-0.5 shrink-0 text-rp-green" aria-hidden /> : null}{readinessText(ready)}</p> : null}
            {progress ? <p role="status" className="rp-tabular text-sm text-rp-muted">{progress}</p> : null}
            <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={onOpen} disabled={!snap} className={cn(pill, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')}>Open <ArrowUpRight size={14} aria-hidden /></button>
                {snap && <button type="button" onClick={() => openPage(PATHS.travel(p.tripId))} className={cn(pill, 'bg-rp-surface text-rp-ink hover:bg-rp-line')}>Travel mode</button>}
                <button type="button" onClick={() => void checkReadiness(memberId, p.tripId).then(setReady)} className={cn(pill, 'bg-rp-surface text-rp-ink hover:bg-rp-line')} aria-label={`Check ${p.name} works offline`}>Check offline</button>
                {online && canUpdate ? <button type="button" onClick={onUpdate} className={cn(pill, 'bg-rp-surface text-rp-ink hover:bg-rp-line')}><ArrowsClockwise size={14} aria-hidden /> Update</button> : null}
                {online && snap && cov && !health.mapComplete ? <button type="button" disabled={!!progress} onClick={() => void resume()} className={cn(pill, 'bg-rp-surface text-rp-ink hover:bg-rp-line')}><DownloadSimple size={14} aria-hidden /> Finish map</button> : null}
                <button type="button" onClick={onRemove} aria-label={`Remove ${p.name} from this device`} className={cn(pill, 'ml-auto text-rp-rust hover:bg-rp-rust/10')}><Trash size={14} aria-hidden /> Remove</button>
            </div>
        </li>
    );
};

export const OfflinePacksSheet: React.FC<{
    memberId: string;
    open: boolean;
    onClose: () => void;
    packs: PackMeta[];
    online: boolean;
    /** Whether the live trip is loaded, so Update can refresh the copy from it. */
    canUpdate: (tripId: string) => boolean;
    onOpen: (tripId: string) => void;
    onUpdate: (tripId: string) => void;
    onRemove: (tripId: string) => void;
}> = ({ memberId, open, onClose, packs, online, canUpdate, onOpen, onUpdate, onRemove }) => {
    const [storage, setStorage] = useState<Awaited<ReturnType<typeof storageSummary>> | null>(null);
    useEffect(() => { if (open) void storageSummary().then(setStorage); }, [open, packs]);
    return (
        <RpSheet open={open} onClose={onClose} title="Saved for offline" subtitle={online ? `${packs.length} ${packs.length === 1 ? 'trip' : 'trips'} on this device` : "You're offline: these still work"} width={460}>
            {packs.length === 0 ? (
                <RpEmpty title="Nothing saved yet">Open a trip's menu and choose Save for offline. Its dates, bookings and booking references, stays, notes, places and your visit answers are kept on this device.</RpEmpty>
            ) : (
                <ul className="flex flex-col gap-3 py-1" aria-label="Saved trips">
                    {packs.map(p => (
                        <PackRow key={p.tripId} memberId={memberId} p={p} online={online} canUpdate={canUpdate(p.tripId)}
                            onOpen={() => onOpen(p.tripId)} onUpdate={() => onUpdate(p.tripId)} onRemove={() => onRemove(p.tripId)} />
                    ))}
                </ul>
            )}
            <div className="flex flex-col gap-2 px-1 pt-3 text-xs text-rp-muted" data-testid="offline-policy">
                <p className="flex items-start gap-2"><DownloadSimple size={14} className="mt-0.5 shrink-0" aria-hidden />Maps come from OpenFreeMap and cover the trip's area only up to the zoom shown; past that, or outside it, the map is blank offline. Directions and live updates need a connection.</p>
                {storage?.usage != null && storage.quota ? <p className="rp-tabular">This site uses {describeBytes(storage.usage)} of the {describeBytes(storage.quota)} the browser allows here.</p> : null}
                {storage?.persisted != null ? <p>{storage.persisted ? 'The browser keeps these copies until you remove them.' : 'The browser may clear these copies if the device runs low on space. Installing the app makes that less likely.'}</p> : null}
                <p>Copies belong to your account on this device. Signing out removes them; another account never sees them.</p>
            </div>
        </RpSheet>
    );
};
