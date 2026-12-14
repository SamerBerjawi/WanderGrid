import React, { useEffect, useState } from 'react';
import type { StudioBrief, StudioItemState, StudioPlaceDetail } from '../../../types/tripStudio';
import { studio } from '../../../services/tripStudio';
import { errorMessage } from '../../../services/toast';
import { RpSheet } from '../ui';
import { ArrowSquareOut, Info } from '../../ui/hugeicons';
import { BOOKING_LABEL, CommonsImage, PRIORITY_LABEL, SETTING_LABEL, SeasonChip, StateButtons, TRAIL_DIFFICULTY_LABEL, TRAIL_ROUTE_LABEL, Tag, categoryLabel, formatDuration, seasonWord } from './StudioParts';
import { seasonStatusInMonth } from '../../../backend_files/tripStudio/packCore.mjs';
import { briefLabel, MONTH_NAMES } from '../../../utils/studioDraft';
import { SaveStudioPlace } from '../places/SaveStudioPlace';
import { LiveDetails } from './LiveDetails';
import { ReadMore } from './DestinationGuide';

/**
 * One place in full (docs/TRIP_STUDIO.md): what the pack knows, what it does not ("Unknown", never a guess), its
 * seasons, and where each fact came from.
 */

const Fact: React.FC<{ label: string; value: React.ReactNode | null | undefined; note?: string }> = ({ label, value, note }) => (
    <div className="flex min-h-11 items-start justify-between gap-4 border-b border-rp-line/60 py-2.5 last:border-b-0">
        <dt className="text-sm text-rp-muted">{label}</dt>
        <dd className="text-right text-sm text-rp-ink">
            {value ?? <span className="text-rp-muted">Unknown</span>}
            {note ? <span className="block text-xs text-rp-muted">{note}</span> : null}
        </dd>
    </div>
);

const TRI_WORD: Record<string, string> = { yes: 'Yes', no: 'No', limited: 'Limited' };

export const PlaceSheet: React.FC<{
    placeId: string | null;
    brief: StudioBrief;
    state: StudioItemState | null;
    onState: (place: { id: string; name: string; destinationId: string }, s: StudioItemState) => void;
    onClose: () => void;
}> = ({ placeId, brief, state, onState, onClose }) => {
    const [detail, setDetail] = useState<StudioPlaceDetail | null>(null);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!placeId) return;
        let live = true;
        setDetail(null); setError('');
        studio.place(placeId, brief)
            .then(d => { if (live) { if (d) setDetail(d); else setError('This place is not in an installed pack any more.'); } })
            .catch(e => { if (live) setError(errorMessage(e, 'Could not read this place.')); });
        return () => { live = false; };
    }, [placeId, brief.month, brief.year, brief.start, brief.end]); // eslint-disable-line react-hooks/exhaustive-deps

    const p = detail?.place;
    const year = brief.year || new Date().getFullYear();
    return (
        <RpSheet open={!!placeId} onClose={onClose} title={p?.name || 'Place'} subtitle={p?.localName || undefined} width={460}>
            {error ? <p className="text-sm text-rp-rust">{error}</p> : null}
            {!p && !error ? <p className="text-sm text-rp-muted">Loading…</p> : null}
            {p ? (
                <div className="flex flex-col gap-5">
                    <CommonsImage image={p.image ?? null} width={900} alt={p.name} credit className="aspect-[3/2] w-full rounded-rp-inset" />
                    <SaveStudioPlace detail={detail!} />
                    <div className="flex flex-wrap items-center gap-1.5">
                        {p.priority !== 'standard' ? <Tag tone={p.priority === 'iconic' ? 'ink' : p.priority === 'hidden-gem' ? 'green' : 'inset'}>{PRIORITY_LABEL[p.priority]}</Tag> : null}
                        {p.categories.map(c => <Tag key={c}>{categoryLabel(c)}</Tag>)}
                    </div>
                    <p className="text-[15px] leading-relaxed text-rp-ink">{p.summary}</p>
                    {p.hiddenGem ? <p className="rounded-rp-inset bg-rp-inset/60 p-3 text-sm text-rp-ink"><span className="font-medium">Why it is a hidden gem: </span>{p.hiddenGem.reason}</p> : null}
                    <StateButtons value={state} onChange={s => onState({ id: p.id, name: p.name, destinationId: p.destinationId }, s)} name={p.name} />

                    {detail!.fit ? (
                        <section className="flex flex-col gap-2">
                            <h3 className="text-xs font-medium text-rp-muted">For {briefLabel(brief)}</h3>
                            <div className="flex flex-col gap-1 rounded-rp-inset bg-rp-inset/60 p-3">
                                <SeasonChip status={detail!.fit.status} label={`${detail!.fit.label}: ${seasonWord(detail!.fit.status)}`} />
                                <p className="text-xs text-rp-muted">{detail!.fit.reason}{detail!.fit.date ? ` (${detail!.fit.date})` : ''}</p>
                            </div>
                        </section>
                    ) : null}

                    {detail!.seasons.length ? (
                        <section className="flex flex-col gap-2">
                            <h3 className="text-xs font-medium text-rp-muted">Seasons and events in {year}</h3>
                            <ul className="flex flex-col gap-3 rounded-rp-inset bg-rp-inset/60 p-3">
                                {detail!.seasons.map(s => (
                                    <li key={s.id} className="flex flex-col gap-1.5">
                                        <span className="text-sm font-medium text-rp-ink">{s.label}</span>
                                        <div className="grid grid-cols-12 gap-0.5" aria-label={`${s.label} by month`}>
                                            {MONTH_NAMES.map((m, i) => {
                                                const st = seasonStatusInMonth(s, i + 1, year).status;
                                                return (
                                                    <span key={m} title={`${m}: ${seasonWord(st)}`} className={`flex h-6 items-center justify-center rounded text-2xs ${st === 'in' ? 'bg-rp-green text-rp-paper' : st === 'edge' ? 'bg-rp-mustard text-rp-on-mustard' : 'bg-rp-surface text-rp-muted'}`}>
                                                        {m[0]}<span className="sr-only">{m.slice(1)}: {seasonWord(st)}</span>
                                                    </span>
                                                );
                                            })}
                                        </div>
                                        {s.note ? <p className="text-xs text-rp-muted">{s.note}</p> : null}
                                        <p className="text-2xs text-rp-muted">Confidence: {s.confidence.replace('-', ' ')}</p>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ) : null}

                    {p.trail && (p.trail.difficulty || p.trail.distanceKm != null || p.trail.ascentM != null || p.trail.elevationM != null || p.trail.routeType) ? (
                        <section className="flex flex-col gap-2">
                            <h3 className="text-xs font-medium text-rp-muted">Trail &amp; outdoor</h3>
                            <dl className="rounded-rp-inset bg-rp-inset/60 px-3">
                                {p.trail.difficulty ? (
                                    <Fact
                                        label="Difficulty"
                                        value={TRAIL_DIFFICULTY_LABEL[p.trail.difficulty] || p.trail.difficulty}
                                        note={p.trail.sacScale ? `OpenStreetMap scale: ${p.trail.sacScale.replace(/_/g, ' ')}` : undefined}
                                    />
                                ) : null}
                                {p.trail.distanceKm != null ? <Fact label="Distance" value={`${p.trail.distanceKm} km`} /> : null}
                                {p.trail.ascentM != null ? <Fact label="Elevation gain" value={`+${p.trail.ascentM.toLocaleString()} m`} /> : null}
                                {p.trail.elevationM != null ? <Fact label="Elevation" value={`${p.trail.elevationM.toLocaleString()} m`} /> : null}
                                {p.trail.routeType ? <Fact label="Route type" value={TRAIL_ROUTE_LABEL[p.trail.routeType] || p.trail.routeType} /> : null}
                            </dl>
                        </section>
                    ) : null}

                    <section className="flex flex-col gap-2">
                        <h3 className="text-xs font-medium text-rp-muted">Practical</h3>
                        <dl className="rounded-rp-inset bg-rp-inset/60 px-3">
                            <Fact label="Time to allow" value={formatDuration(p.duration)} note={p.duration?.basis === 'editorial' ? 'Editor estimate' : p.duration?.basis === 'rule' ? 'Estimated by rule' : undefined} />
                            <Fact label="Setting" value={p.setting ? SETTING_LABEL[p.setting] : null} />
                            <Fact label="Booking" value={p.booking ? BOOKING_LABEL[p.booking] : null} />
                            <Fact label="Opening hours" value={p.openingHours?.osm ?? null} note={p.openingHours ? 'OpenStreetMap; check before you go' : 'Check the official site'} />
                            <Fact label="Price" value={p.price ? `${p.price.amount.toLocaleString()} ${p.price.currency}` : null} note={p.price ? `As of ${p.price.asOf}${p.price.note ? `. ${p.price.note}` : ''}` : undefined} />
                            <Fact label="Wheelchair" value={p.suitability?.wheelchair && p.suitability.wheelchair !== 'unknown' ? TRI_WORD[p.suitability.wheelchair] : null} />
                            <Fact label="Stroller" value={p.suitability?.stroller && p.suitability.stroller !== 'unknown' ? TRI_WORD[p.suitability.stroller] : null} />
                            {p.heritage?.length ? <Fact label="Heritage" value={p.heritage.join(', ')} /> : null}
                        </dl>
                        <p className="flex items-start gap-1.5 text-xs text-rp-muted"><Info size={14} className="mt-px shrink-0" aria-hidden />Unknown means the sources do not say. WanderGrid never fills in hours, prices or crowds.</p>
                    </section>

                    <LiveDetails placeId={p.id} />

                    {(p.website || p.links?.length || p.wikidata) ? (
                        <section className="flex flex-col gap-2">
                            <h3 className="text-xs font-medium text-rp-muted">Links</h3>
                            <ul className="flex flex-wrap gap-2">
                                {p.website ? <li><a className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-inset px-4 text-sm text-rp-ink hover:bg-rp-line" href={p.website} target="_blank" rel="noopener noreferrer">Official site <ArrowSquareOut size={14} aria-hidden /></a></li> : null}
                                {p.links?.map(l => <li key={l.url}><a className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-inset px-4 text-sm text-rp-ink hover:bg-rp-line" href={l.url} target="_blank" rel="noopener noreferrer">{l.label} <ArrowSquareOut size={14} aria-hidden /></a></li>)}
                                {p.lat != null && p.lon != null ? <li><a className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-inset px-4 text-sm text-rp-ink hover:bg-rp-line" href={`https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}#map=16/${p.lat}/${p.lon}`} target="_blank" rel="noopener noreferrer">Map <ArrowSquareOut size={14} aria-hidden /></a></li> : null}
                            </ul>
                        </section>
                    ) : null}

                    {detail!.countryCode ? <section className="flex flex-col gap-2"><ReadMore name={p.name} countryCode={detail!.countryCode} picks={p.picks} /></section> : null}

                    <section className="flex flex-col gap-2">
                        <h3 className="text-xs font-medium text-rp-muted">Sources</h3>
                        <ul className="flex flex-col gap-2 rounded-rp-inset bg-rp-inset/60 p-3 text-xs text-rp-muted">
                            {p.sources.map((s, i) => {
                                const src = detail!.sources.find(x => x.id === s.id);
                                return (
                                    <li key={`${s.id}-${i}`}>
                                        <span className="text-rp-ink">{src?.name || s.id}</span>
                                        {s.fields?.length ? ` for ${s.fields.join(', ')}` : ''}
                                        {s.retrieved ? `, read ${s.retrieved}` : ''}
                                        {src ? ` · ${src.license}` : ''}
                                        {s.url ? <> · <a href={s.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-rp-ink">record</a></> : null}
                                    </li>
                                );
                            })}
                            {detail!.pack ? <li>Pack {detail!.pack.id} {detail!.pack.version}</li> : null}
                        </ul>
                    </section>
                </div>
            ) : null}
        </RpSheet>
    );
};

export default PlaceSheet;
