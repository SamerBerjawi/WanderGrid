import React, { useMemo, useState } from 'react';
import type { Carrier } from '../../../types';
import { getFlagEmoji } from '../../../services/routeCorridor';
import { Airplane, Buildings, Cloud, Globe, MagnifyingGlass, MapPin, Star, Tag } from '../../ui/hugeicons';
import { RpCarrierLogo } from '../CarrierLogos';
import { RpChip, RpEmpty } from '../ui';
import { carrierLabel, journeyStatus, placeCode, placeName, type JourneyRecord } from '../../../utils/journeysModel';
import { formatDate, formatCurrency } from '../../../utils/formatters';
import type { FlightFilterState } from '../../../utils/flightFilters';
import { buildAircraftCatalog, buildAirlinePassport, buildAirportPassport } from '../../../utils/flightLogbook';
import { openPage } from '../../../utils/appNavigation';
import { cn } from '../../../utils/cn';

/**
 * Aviation Logbook subview (`LOG-01`, `LOG-02`, `LOG-03`):
 * Normalized collections derived strictly from authorized logged flights — Aircraft & Airframes,
 * Airline Passport (effective-date alliances, punctuality, fleet), Airport Passport (stay vs
 * transit-only, on-demand METAR, Map 2.0 link), and Starred / Flight Diary.
 */

type LogbookTab = 'aircraft' | 'airlines' | 'airports' | 'diary';

export const FlightsLogbook: React.FC<{
    records: JourneyRecord[];
    onFilterLog: (patch: Partial<FlightFilterState>) => void;
    onOpenFlight: (rec: JourneyRecord) => void;
    initialAirport?: string;
    brandfetchApiKey?: string;
    carriers?: Carrier[];
}> = ({ records, onFilterLog, onOpenFlight, initialAirport, brandfetchApiKey, carriers }) => {
    const [tab, setTab] = useState<LogbookTab>(() => (initialAirport ? 'airports' : 'aircraft'));
    const [aircraftMode, setAircraftMode] = useState<'models' | 'airframes'>('models');
    const [query, setQuery] = useState(() => initialAirport || '');
    const [metarByCode, setMetarByCode] = useState<Record<string, string>>({});

    const now = Date.now();
    const aircraftCatalog = useMemo(() => buildAircraftCatalog(records, now), [records, now]);
    const airlinePassport = useMemo(() => buildAirlinePassport(records, now), [records, now]);
    const airportPassport = useMemo(() => buildAirportPassport(records, now), [records, now]);

    const favoritesAndDiary = useMemo(() => {
        return records.filter(r =>
            r.flight.favorite || r.flight.rating || r.flight.airlineRating || r.flight.aircraftRating ||
            r.flight.diaryNote?.trim() || (r.flight.tags && r.flight.tags.length > 0)
        );
    }, [records]);

    const qLower = query.trim().toLowerCase();

    const filteredModels = useMemo(() => {
        if (!qLower) return aircraftCatalog.models;
        return aircraftCatalog.models.filter(m =>
            m.model.toLowerCase().includes(qLower) ||
            m.manufacturer.toLowerCase().includes(qLower) ||
            m.tails.some(t => t.toLowerCase().includes(qLower))
        );
    }, [aircraftCatalog.models, qLower]);

    const filteredAirframes = useMemo(() => {
        if (!qLower) return aircraftCatalog.airframes;
        return aircraftCatalog.airframes.filter(a =>
            a.registration.toLowerCase().includes(qLower) ||
            a.model.toLowerCase().includes(qLower) ||
            a.operators.some(o => o.toLowerCase().includes(qLower))
        );
    }, [aircraftCatalog.airframes, qLower]);

    const filteredAirlines = useMemo(() => {
        if (!qLower) return airlinePassport;
        return airlinePassport.filter(a =>
            a.label.toLowerCase().includes(qLower) ||
            a.code.toLowerCase().includes(qLower) ||
            a.alliances.some(al => al.toLowerCase().includes(qLower))
        );
    }, [airlinePassport, qLower]);

    const filteredAirports = useMemo(() => {
        if (!qLower) return airportPassport;
        return airportPassport.filter(ap =>
            ap.code.toLowerCase().includes(qLower) ||
            ap.name.toLowerCase().includes(qLower) ||
            ap.countryCode.toLowerCase().includes(qLower)
        );
    }, [airportPassport, qLower]);

    const loadAirportMetar = async (code: string) => {
        setMetarByCode(prev => ({ ...prev, [code]: 'Checking METAR…' }));
        try {
            const headers: Record<string, string> = {};
            try { const tok = localStorage.getItem('wandergrid_session_token'); if (tok) headers.Authorization = `Bearer ${tok}`; } catch { /* ignore */ }
            const res = await fetch(`/api/aviation/weather/${encodeURIComponent(code)}`, { headers });
            if (!res.ok) {
                setMetarByCode(prev => ({ ...prev, [code]: 'No current METAR' }));
                return;
            }
            const body = await res.json() as { ok?: boolean; tempC?: number | null; windSpeedKt?: number | null; flightCategory?: string | null };
            if (!body?.ok) {
                setMetarByCode(prev => ({ ...prev, [code]: 'No current METAR' }));
                return;
            }
            const txt = [
                body.tempC != null ? `${Math.round(body.tempC)}°C` : '',
                body.windSpeedKt != null ? `${body.windSpeedKt} kt` : '',
                body.flightCategory || '',
            ].filter(Boolean).join(' · ') || 'METAR OK';
            setMetarByCode(prev => ({ ...prev, [code]: txt }));
        } catch {
            setMetarByCode(prev => ({ ...prev, [code]: 'Weather unavailable' }));
        }
    };

    if (records.length === 0) {
        return (
            <div className="rounded-rp-card bg-rp-surface p-4 rp-shadow-rest">
                <RpEmpty title="Your aviation logbook is empty">Log flights to build your airline, airport, airframe, and flight diary collections.</RpEmpty>
            </div>
        );
    }

    const { completedTotal, withAircraftType, withTailNumber } = aircraftCatalog.coverage;

    return (
        <div className="flex flex-col gap-4">
            {/* Coverage summary & section tabs */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-rp-card bg-rp-surface p-4 rp-shadow-rest">
                <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Logbook sections">
                    <RpChip selected={tab === 'aircraft'} onClick={() => setTab('aircraft')}>
                        <Airplane size={14} aria-hidden /> Aircraft ({aircraftCatalog.models.length})
                    </RpChip>
                    <RpChip selected={tab === 'airlines'} onClick={() => setTab('airlines')}>
                        <Buildings size={14} aria-hidden /> Airlines ({airlinePassport.length})
                    </RpChip>
                    <RpChip selected={tab === 'airports'} onClick={() => setTab('airports')}>
                        <Globe size={14} aria-hidden /> Airports ({airportPassport.length})
                    </RpChip>
                    <RpChip selected={tab === 'diary'} onClick={() => setTab('diary')}>
                        <Star size={14} aria-hidden /> Diary ({favoritesAndDiary.length})
                    </RpChip>
                </div>
                <span className="rp-tabular text-xs text-rp-muted">
                    {completedTotal > 0
                        ? `${withAircraftType} of ${completedTotal} completed flights have aircraft type · ${withTailNumber} have tail`
                        : `${records.filter(r => journeyStatus(r.flight, now).state !== 'cancelled').length} active flights`}
                </span>
            </div>

            {tab !== 'diary' ? (
                <div className="relative">
                    <MagnifyingGlass size={16} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-rp-muted" aria-hidden />
                    <input
                        type="search"
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        placeholder={tab === 'aircraft' ? 'Search aircraft model, manufacturer or tail…' : tab === 'airlines' ? 'Search airline, IATA code or alliance…' : 'Search airport code, city or country…'}
                        aria-label="Search aviation logbook"
                        className="min-h-11 w-full rounded-rp-tile bg-rp-surface pr-4 pl-10 text-sm text-rp-ink rp-shadow-rest outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                    />
                </div>
            ) : null}

            {/* Tab 1: Aircraft & Airframes (LOG-01) */}
            {tab === 'aircraft' ? (
                <section aria-label="Aircraft and airframe collection" className="flex flex-col gap-3 rounded-rp-card bg-rp-surface p-4 rp-shadow-rest">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                            <RpChip selected={aircraftMode === 'models'} onClick={() => setAircraftMode('models')}>
                                Aircraft types ({filteredModels.length})
                            </RpChip>
                            <RpChip selected={aircraftMode === 'airframes'} onClick={() => setAircraftMode('airframes')}>
                                Unique tails ({filteredAirframes.length})
                            </RpChip>
                        </div>
                    </div>

                    {aircraftMode === 'models' ? (
                        filteredModels.length === 0 ? (
                            <p className="py-4 text-sm text-rp-muted">No aircraft models logged yet. Enrich flights or enter aircraft types in the editor.</p>
                        ) : (
                            <div className="grid gap-2 sm:grid-cols-2">
                                {filteredModels.map(ac => (
                                    <button
                                        key={ac.key}
                                        type="button"
                                        onClick={() => onFilterLog({ aircraft: ac.key })}
                                        className="flex min-h-14 flex-col justify-between gap-1.5 rounded-rp-inset bg-rp-inset/60 p-3 text-left outline-none hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                                    >
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="truncate text-sm font-semibold text-rp-ink">{ac.model}</span>
                                            <span className="flex shrink-0 items-center gap-1.5">
                                                {ac.operators.length > 0 ? (
                                                    <span className="flex items-center -space-x-1.5" aria-hidden>
                                                        {ac.operators.slice(0, 3).map(op => (
                                                            <RpCarrierLogo
                                                                key={op}
                                                                provider={op}
                                                                brandfetchApiKey={brandfetchApiKey}
                                                                carriers={carriers}
                                                                fallback={Airplane}
                                                                iconClassName="text-rp-rust"
                                                                size="sm"
                                                                className="size-6 rounded-md ring-1 ring-rp-surface"
                                                            />
                                                        ))}
                                                    </span>
                                                ) : null}
                                                <span className="rp-tabular text-xs font-medium text-rp-ink">{ac.completedCount + ac.upcomingCount} legs</span>
                                            </span>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-1.5 text-2xs text-rp-muted">
                                            <span className="rounded-full bg-rp-surface px-2 py-0.5 font-medium text-rp-ink">{ac.manufacturer}</span>
                                            {ac.bodyClass !== 'unknown' ? <span className="rounded-full bg-rp-surface px-2 py-0.5 capitalize">{ac.bodyClass}</span> : null}
                                            <span className="rounded-full bg-rp-surface px-2 py-0.5">
                                                {ac.evidenceBasis === 'verified_actual' ? 'Observed flown' : 'Scheduled / entered'}
                                            </span>
                                            {ac.avgRating != null ? <span className="rp-tabular text-rp-ochre">★ {ac.avgRating}</span> : null}
                                        </div>
                                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-rp-muted">
                                            <span className="rp-tabular">{ac.km > 0 ? `${ac.km.toLocaleString('en-US')} km` : '—'}{ac.tails.length > 0 ? ` · ${ac.tails.length} tail${ac.tails.length === 1 ? '' : 's'}` : ''}</span>
                                            {ac.firstFlightDate ? <span className="rp-tabular">{formatDate(ac.firstFlightDate, 'short-with-year')}{ac.lastFlightDate && ac.lastFlightDate !== ac.firstFlightDate ? ` – ${formatDate(ac.lastFlightDate, 'short-with-year')}` : ''}</span> : null}
                                        </div>
                                    </button>
                                ))}
                            </div>
                        )
                    ) : filteredAirframes.length === 0 ? (
                        <p className="py-4 text-sm text-rp-muted">No tail registrations recorded yet. Historical tail numbers are only shown when observed or entered — never guessed from current fleets.</p>
                    ) : (
                        <div className="grid gap-2 sm:grid-cols-2">
                            {filteredAirframes.map(af => (
                                <button
                                    key={af.registration}
                                    type="button"
                                    onClick={() => onFilterLog({ aircraft: af.registration.toLowerCase() })}
                                    className="flex min-h-14 flex-col justify-between gap-1 rounded-rp-inset bg-rp-inset/60 p-3 text-left outline-none hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="flex min-w-0 items-center gap-2">
                                            <RpCarrierLogo
                                                provider={af.operators[0]}
                                                brandfetchApiKey={brandfetchApiKey}
                                                carriers={carriers}
                                                fallback={Airplane}
                                                iconClassName="text-rp-rust"
                                                size="sm"
                                                className="size-6 rounded-md"
                                            />
                                            <span className="rp-tabular truncate text-sm font-semibold text-rp-ink">{af.registration}</span>
                                        </span>
                                        <span className="rp-tabular shrink-0 text-xs text-rp-muted">{af.completedCount + af.upcomingCount} flight{af.completedCount + af.upcomingCount === 1 ? '' : 's'}</span>
                                    </div>
                                    <span className="truncate text-xs text-rp-ink">{af.model} · {af.operators.join(', ') || 'Operator unknown'}</span>
                                    <span className="rp-tabular text-2xs text-rp-muted">
                                        {af.routes.slice(0, 3).join(', ')}{af.routes.length > 3 ? ` +${af.routes.length - 3}` : ''}
                                        {af.icao24 ? ` · ICAO24 ${af.icao24}` : ''}
                                    </span>
                                </button>
                            ))}
                        </div>
                    )}
                </section>
            ) : null}

            {/* Tab 2: Airline Passport (LOG-02) */}
            {tab === 'airlines' ? (
                <section aria-label="Airline passport" className="flex flex-col gap-2 rounded-rp-card bg-rp-surface p-4 rp-shadow-rest">
                    {filteredAirlines.length === 0 ? (
                        <p className="py-4 text-sm text-rp-muted">No matching airlines found.</p>
                    ) : (
                        <div className="grid gap-2 sm:grid-cols-2">
                            {filteredAirlines.map(al => (
                                <button
                                    key={al.key}
                                    type="button"
                                    onClick={() => onFilterLog({ airline: al.key })}
                                    className="flex min-h-14 flex-col justify-between gap-1.5 rounded-rp-inset bg-rp-inset/60 p-3 text-left outline-none hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                                >
                                    <div className="flex items-center justify-between gap-2.5">
                                        <div className="flex min-w-0 items-center gap-2.5">
                                            <RpCarrierLogo
                                                provider={al.label}
                                                identifier={al.code ? `${al.code}1` : undefined}
                                                brandfetchApiKey={brandfetchApiKey}
                                                carriers={carriers}
                                                fallback={Airplane}
                                                iconClassName="text-rp-rust"
                                                size="md"
                                            />
                                            <span className="truncate text-sm font-semibold text-rp-ink">{al.label}{al.code ? ` (${al.code})` : ''}</span>
                                        </div>
                                        <span className="rp-tabular shrink-0 text-xs font-medium text-rp-ink">{al.completedCount + al.upcomingCount} flights</span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5 text-2xs text-rp-muted">
                                        {al.alliances.map(all => (
                                            <span key={all} className="rounded-full bg-rp-surface px-2 py-0.5 font-medium text-rp-ink">{all}</span>
                                        ))}
                                        {al.onTimePct != null ? (
                                            <span className="rp-tabular rounded-full bg-rp-green/15 px-2 py-0.5 font-semibold text-rp-green">
                                                {al.onTimePct}% on-time (n={al.punctualitySampleSize})
                                            </span>
                                        ) : null}
                                        {al.avgRating != null ? <span className="rp-tabular text-rp-ochre">★ {al.avgRating}</span> : null}
                                    </div>
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-rp-muted">
                                        <span className="rp-tabular">
                                            {al.km.toLocaleString('en-US')} km
                                            {al.totalCost > 0 ? ` · ${formatCurrency(al.totalCost)}` : ''}
                                            {al.fleetTypes.length > 0 ? ` · ${al.fleetTypes.length} types` : ''}
                                        </span>
                                        {al.firstFlightDate ? <span className="rp-tabular">{formatDate(al.firstFlightDate, 'short-with-year')}</span> : null}
                                    </div>
                                </button>
                            ))}
                        </div>
                    )}
                </section>
            ) : null}

            {/* Tab 3: Airport Passport (LOG-03) */}
            {tab === 'airports' ? (
                <section aria-label="Airport passport" className="flex flex-col gap-2 rounded-rp-card bg-rp-surface p-4 rp-shadow-rest">
                    {filteredAirports.length === 0 ? (
                        <p className="py-4 text-sm text-rp-muted">No matching airports found.</p>
                    ) : (
                        <div className="grid gap-2 sm:grid-cols-2">
                            {filteredAirports.map(ap => (
                                <div key={ap.code} className="flex flex-col justify-between gap-2 rounded-rp-inset bg-rp-inset/60 p-3">
                                    <div className="flex items-start justify-between gap-2">
                                        <button type="button" onClick={() => onFilterLog({ airport: ap.code })} className="min-w-0 text-left outline-none hover:underline">
                                            <p className="rp-tabular text-sm font-semibold text-rp-ink">
                                                {ap.countryCode ? `${getFlagEmoji(ap.countryCode)} ` : ''}{ap.code} · {ap.name}{ap.countryCode ? ` (${ap.countryCode})` : ''}
                                            </p>
                                            <p className="rp-tabular mt-0.5 text-xs text-rp-muted">
                                                {ap.departures} dep · {ap.arrivals} arr{ap.transitCount > 0 ? ` · ${ap.transitCount} connection` : ''} · {ap.connectedCodes.length} routes
                                            </p>
                                        </button>
                                        <span className={cn(
                                            'shrink-0 rounded-full px-2 py-0.5 text-2xs font-semibold',
                                            ap.transitOnly ? 'bg-rp-mustard/25 text-rp-on-mustard' : 'bg-rp-surface text-rp-ink'
                                        )}>
                                            {ap.transitOnly ? 'Transit only' : `${ap.stayCount} stay movement${ap.stayCount === 1 ? '' : 's'}`}
                                        </span>
                                    </div>
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-rp-muted">
                                        {metarByCode[ap.code] ? (
                                            <span>METAR: {metarByCode[ap.code]}</span>
                                        ) : (
                                            <span className="flex min-w-0 items-center gap-1.5">
                                                {ap.airlines.length > 0 ? (
                                                    <span className="flex shrink-0 items-center -space-x-1" aria-hidden>
                                                        {ap.airlines.slice(0, 3).map(alName => (
                                                            <RpCarrierLogo
                                                                key={alName}
                                                                provider={alName}
                                                                brandfetchApiKey={brandfetchApiKey}
                                                                carriers={carriers}
                                                                fallback={Airplane}
                                                                iconClassName="text-rp-rust"
                                                                size="sm"
                                                                className="size-5 rounded-md ring-1 ring-rp-surface"
                                                            />
                                                        ))}
                                                    </span>
                                                ) : null}
                                                <span className="truncate">{ap.airlines.slice(0, 3).join(', ')}</span>
                                            </span>
                                        )}
                                        <span className="flex items-center gap-1.5">
                                            <button type="button" onClick={() => void loadAirportMetar(ap.code)} className="inline-flex min-h-8 items-center gap-1 rounded-full bg-rp-surface px-2.5 font-medium text-rp-ink hover:bg-rp-line">
                                                <Cloud size={12} aria-hidden /> Weather
                                            </button>
                                            <button type="button" onClick={() => openPage(ap.mapUrl)} className="inline-flex min-h-8 items-center gap-1 rounded-full bg-rp-surface px-2.5 font-medium text-rp-ink hover:bg-rp-line">
                                                <MapPin size={12} aria-hidden /> Map
                                            </button>
                                        </span>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </section>
            ) : null}

            {/* Tab 4: Favorites & Flight Diary */}
            {tab === 'diary' ? (
                <section aria-label="Favorites and flight diary" className="flex flex-col gap-3 rounded-rp-card bg-rp-surface p-4 rp-shadow-rest">
                    <div className="flex items-center justify-between gap-2">
                        <h2 className="flex items-center gap-2 text-sm font-semibold text-rp-ink"><Star size={16} className="text-rp-ochre" aria-hidden /> Favorites & Flight Diary ({favoritesAndDiary.length})</h2>
                        {favoritesAndDiary.length > 0 ? (
                            <button type="button" onClick={() => onFilterLog({ favoritesOnly: true })} className="inline-flex min-h-11 items-center rounded-full px-3 text-xs font-medium text-rp-muted outline-none hover:bg-rp-inset hover:text-rp-ink">
                                Filter starred
                            </button>
                        ) : null}
                    </div>
                    {favoritesAndDiary.length === 0 ? (
                        <p className="py-4 text-sm text-rp-muted">Star a flight, add tags, rate the airline/aircraft, or save diary notes inside any flight's detail sheet.</p>
                    ) : (
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {favoritesAndDiary.map(rec => {
                                const f = rec.flight;
                                return (
                                    <button
                                        key={f.id}
                                        type="button"
                                        onClick={() => onOpenFlight(rec)}
                                        className="flex flex-col gap-1.5 rounded-rp-inset bg-rp-inset/60 p-3 text-left outline-none hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                                    >
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="flex min-w-0 items-center gap-2">
                                                <RpCarrierLogo
                                                    provider={f.provider}
                                                    identifier={f.identifier}
                                                    src={f.logoUrl}
                                                    brandfetchApiKey={brandfetchApiKey}
                                                    carriers={carriers}
                                                    fallback={Airplane}
                                                    iconClassName="text-rp-rust"
                                                    size="sm"
                                                    className="size-6 rounded-md"
                                                />
                                                <span className="rp-tabular truncate text-sm font-semibold text-rp-ink">{placeCode(f.origin, f.mode)} → {placeCode(f.destination, f.mode)}</span>
                                            </span>
                                            <span className="flex shrink-0 items-center gap-1 text-xs text-rp-ochre">
                                                {f.favorite ? <Star size={14} weight="fill" aria-label="Starred" /> : null}
                                                {f.rating ? <span className="rp-tabular font-semibold">{f.rating}/5</span> : null}
                                            </span>
                                        </div>
                                        <span className="truncate text-xs text-rp-muted">{carrierLabel(f)} {f.identifier} · {f.departureDate ? formatDate(f.departureDate, 'short-with-year') : 'Undated'}</span>
                                        <span className="truncate text-2xs text-rp-muted">{placeName(f.origin)} → {placeName(f.destination)}</span>
                                        {f.diaryNote ? <p className="line-clamp-2 text-xs text-rp-ink">{f.diaryNote}</p> : null}
                                        {f.tags && f.tags.length > 0 ? (
                                            <div className="mt-1 flex flex-wrap gap-1">
                                                {f.tags.slice(0, 3).map(tg => (
                                                    <span key={tg} className="inline-flex items-center gap-1 rounded-full bg-rp-surface px-2 py-0.5 text-2xs font-medium text-rp-ink"><Tag size={10} aria-hidden /> {tg}</span>
                                                ))}
                                            </div>
                                        ) : null}
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </section>
            ) : null}
        </div>
    );
};
