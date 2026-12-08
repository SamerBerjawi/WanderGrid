import React, { useId, useMemo, useState } from 'react';
import type { User } from '../../../types';
import { cn } from '../../../utils/cn';
import NumberFlow from '@number-flow/react';
import { BarChart } from '../../bklit/bar-chart';
import { RpMoreButton } from '../ui';
import { RpCarrierLogo } from '../CarrierLogos';
import { RoutesMap } from './RoutesMap';
import { Airplane, ArrowUpRight, Buildings, Clock, CurrencyDollar, Globe, Leaf, Seat, Train, Tree, Users, type Icon } from '../../ui/hugeicons';
import { getActiveCurrency, formatCurrency } from '../../../utils/formatters';
import { aroundTheWorld, byAirport, byCarrier, byClass, byMode, byPassenger, journeyTotals, mostFlownRoute, routeLines, totalCo2, totalsByYear, type JourneyRecord, type Tally } from '../../../utils/journeysModel';
import { comparableYearChange, computeFlightMetrics } from '../../../utils/flightMetrics';
import { personName } from '../../../utils/tripPeople';
import { footprintOf, formatKg, treeYears } from '../../../utils/footprint';

/**
 * The hero card of the Flights page, holding every number: three totals (flights, kilometres, hours in
 * the air, filled with their accent), a still map of where the flights went, and the year-by-year bars.
 * The three totals are also the chart's switch: tap one to chart it per year. On phones the chart sits
 * under the map. Everything follows the page's filters.
 */

type Metric = 'count' | 'km' | 'minutes' | 'cost';
const KEY = 'wandergrid_flights_new_hero_metric';
const keyFor = (land: boolean) => (land ? 'wandergrid_roadtrips_new_hero_metric' : KEY);
const read = (land: boolean): Metric => { try { const v = localStorage.getItem(keyFor(land)); return v === 'km' || v === 'minutes' || v === 'cost' ? v : 'count'; } catch { return 'count'; } };

/** The totals are filled with their accent: ink, green and mustard, each with its own readable text. */
const TONE = {
    ink: { card: 'bg-rp-ink text-rp-on-ink', muted: 'text-rp-on-ink/70', circle: 'bg-rp-on-ink/15', ring: 'ring-rp-ink' },
    green: { card: 'bg-rp-green text-rp-paper', muted: 'text-rp-paper/80', circle: 'bg-rp-paper/20', ring: 'ring-rp-green' },
    mustard: { card: 'bg-rp-mustard text-rp-on-mustard', muted: 'text-rp-on-mustard/70', circle: 'bg-rp-on-mustard/10', ring: 'ring-rp-mustard' },
    rust: { card: 'bg-rp-rust text-rp-paper', muted: 'text-rp-paper/80', circle: 'bg-rp-paper/20', ring: 'ring-rp-rust' },
} as const;

const Total: React.FC<{ icon: Icon; tone: keyof typeof TONE; value: number; unit: string; money?: boolean; sub: string; subShort: string; selected: boolean; onSelect: () => void; label: string }> = ({ icon: IconC, tone, value, unit, money, sub, subShort, selected, onSelect, label }) => {
    const t = TONE[tone];
    return (
        <button
            type="button"
            aria-pressed={selected}
            aria-label={label}
            onClick={onSelect}
            className={cn(
                'flex min-w-0 items-center gap-3 rounded-rp-tile p-3 text-left outline-none transition-[box-shadow,transform] duration-150 sm:p-4',
                'focus-visible:ring-2 focus-visible:ring-rp-muted active:scale-[0.99]',
                t.card,
                selected ? `ring-2 ring-offset-2 ring-offset-rp-surface ${t.ring}` : 'hover:-translate-y-0.5'
            )}
        >
            <span className={cn('hidden size-10 shrink-0 items-center justify-center rounded-full sm:flex', t.circle)}><IconC size={18} aria-hidden /></span>
            <span className="min-w-0">
                <span className="flex flex-wrap items-baseline gap-x-1.5">
                    <NumberFlow value={value} format={money ? { style: 'currency', currency: getActiveCurrency(), maximumFractionDigits: 0 } : { maximumFractionDigits: 0 }} className="rp-tabular text-xl leading-tight font-semibold" />
                    {unit ? <span className={cn('text-sm', t.muted)}>{unit}</span> : null}
                </span>
                <span className={cn('block truncate text-xs leading-snug', t.muted)}><span className="sm:hidden">{subShort}</span><span className="hidden sm:inline">{sub}</span></span>
            </span>
        </button>
    );
};

const TITLE: Record<Metric, string> = { count: 'Flights per year', km: 'Kilometres per year', minutes: 'Hours in the air per year', cost: 'Spend per year' };
const TITLE_LAND: Record<Metric, string> = { count: 'Journeys per year', km: 'Kilometres per year', minutes: 'Hours travelling per year', cost: 'Spend per year' };

/** Top few with a bar for how many, then "+N more", with optional drill-down callback (`UX-04`). */
const Breakdown: React.FC<{ title: string; icon: Icon; rows: Tally[]; unit: string; onSelect?: (key: string) => void; renderLeading?: (row: Tally) => React.ReactNode }> = ({ title, icon: IconC, rows, unit, onSelect, renderLeading }) => {
    const [all, setAll] = useState(false);
    const moreId = useId();
    const top = all ? rows : rows.slice(0, 3);
    const max = Math.max(1, ...top.map(r => r.count));
    return (
        <div className="flex min-w-0 flex-col gap-2 rounded-rp-inset bg-rp-inset/60 p-3">
            <p className="flex items-center gap-1.5 text-xs font-medium text-rp-muted"><IconC size={14} className="text-rp-ochre" aria-hidden /> {title}</p>
            {top.length === 0 ? <p className="text-sm text-rp-muted">None yet</p> : (
                <ul id={moreId} className="flex flex-col gap-2">
                    {top.map(r => (
                        <li key={r.key} className="flex flex-col gap-1">
                            {onSelect ? (
                                <button
                                    type="button"
                                    onClick={() => onSelect(r.key)}
                                    className="flex min-h-8 w-full flex-col gap-1 rounded-md text-left outline-none hover:opacity-80 focus-visible:ring-2 focus-visible:ring-rp-muted"
                                >
                                    <span className="flex w-full items-center justify-between gap-2 text-sm">
                                        <span className="flex min-w-0 items-center gap-2">
                                            {renderLeading?.(r)}
                                            <span className="truncate text-rp-ink">{r.label}</span>
                                        </span>
                                        <span className="rp-tabular shrink-0 font-medium text-rp-ink">{r.count}<span className="font-normal text-rp-muted"> {r.count === 1 && unit.endsWith('s') && unit !== 'visits' ? unit.slice(0, -1) : r.count === 1 && unit === 'visits' ? 'visit' : unit}</span></span>
                                    </span>
                                    <span className="h-1.5 w-full rounded-full bg-rp-line"><span className="block h-full rounded-full bg-rp-ink" style={{ width: `${(r.count / max) * 100}%` }} /></span>
                                </button>
                            ) : (
                                <>
                                    <span className="flex items-center justify-between gap-2 text-sm">
                                        <span className="flex min-w-0 items-center gap-2">
                                            {renderLeading?.(r)}
                                            <span className="truncate text-rp-ink">{r.label}</span>
                                        </span>
                                        <span className="rp-tabular shrink-0 font-medium text-rp-ink">{r.count}<span className="font-normal text-rp-muted"> {r.count === 1 && unit.endsWith('s') && unit !== 'visits' ? unit.slice(0, -1) : r.count === 1 && unit === 'visits' ? 'visit' : unit}</span></span>
                                    </span>
                                    <span className="h-1.5 rounded-full bg-rp-line"><span className="block h-full rounded-full bg-rp-ink" style={{ width: `${(r.count / max) * 100}%` }} /></span>
                                </>
                            )}
                        </li>
                    ))}
                </ul>
            )}
            {rows.length > 3 ? <RpMoreButton count={rows.length - 3} noun={title.toLowerCase()} expanded={all} onToggle={() => setAll(a => !a)} controls={moreId} /> : null}
        </div>
    );
};

/** Footprint: the total, what makes it up (mode for land and sea, cabin for flights), and for land what flying would have added. */
const FootprintStrip: React.FC<{ items: JourneyRecord[]; land: boolean }> = ({ items, land }) => {
    const fp = useMemo(() => footprintOf(items, land ? 'mode' : 'cabin'), [items, land]);
    if (fp.totalKg <= 0) return null;
    const top = fp.rows[0].kg;
    return (
        <div className="flex flex-col gap-3 rounded-rp-inset bg-rp-inset/60 p-3 sm:p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <p className="flex items-center gap-1.5 text-xs font-medium text-rp-muted"><Leaf size={14} className="text-rp-green" aria-hidden /> Carbon footprint, per traveller</p>
                <p className="text-xs text-rp-muted">An estimate from distance{land ? ' and mode' : ', length and cabin'}{land ? '' : '; without the extra warming at altitude'}</p>
            </div>
            <p className="flex flex-wrap items-baseline gap-x-2">
                <span className="rp-tabular text-2xl font-semibold text-rp-ink">{formatKg(fp.totalKg)}</span>
                <span className="text-sm text-rp-muted">CO₂e{treeYears(fp.totalKg) > 0 ? ` · about ${treeYears(fp.totalKg).toLocaleString('en-US')} tree-years to absorb` : ''}</span>
            </p>
            <ul className="grid gap-2 sm:grid-cols-3">
                {fp.rows.slice(0, 3).map(r => (
                    <li key={r.key} className="flex flex-col gap-1">
                        <span className="flex items-baseline justify-between gap-2 text-sm"><span className="truncate text-rp-ink">{r.label}</span><span className="rp-tabular shrink-0 font-medium text-rp-ink">{formatKg(r.kg)}</span></span>
                        <span className="h-1.5 rounded-full bg-rp-line"><span className="block h-full rounded-full bg-rp-green" style={{ width: `${(r.kg / top) * 100}%` }} /></span>
                    </li>
                ))}
            </ul>
            {land && fp.savedVsFlyingKg > 0 ? <p className="text-sm text-rp-green">About {formatKg(fp.savedVsFlyingKg)} less than flying the same distances.</p> : null}
        </div>
    );
};

/** One plain fact with a small label above it. */
const Fact: React.FC<{ icon: Icon; label: string; value: string; note?: string }> = ({ icon: IconC, label, value, note }) => (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-rp-inset bg-rp-inset/60 p-3">
        <p className="flex items-center gap-1.5 text-xs font-medium text-rp-muted"><IconC size={14} className="text-rp-ochre" aria-hidden /> {label}</p>
        <p className="rp-tabular truncate text-base font-semibold text-rp-ink">{value}</p>
        {note ? <p className="truncate text-xs text-rp-muted">{note}</p> : null}
    </div>
);

/** `kind` = 'land' words and breakdowns it for land and sea journeys (Road trips); flights by default. */
export const JourneyHero: React.FC<{
    items: JourneyRecord[];
    kind?: 'flight' | 'land';
    users?: User[];
    onSelectCarrier?: (key: string) => void;
    onSelectAirport?: (code: string) => void;
    onSelectClass?: (cls: string) => void;
}> = ({ items, kind = 'flight', users = [], onSelectCarrier, onSelectAirport, onSelectClass }) => {
    const land = kind === 'land';
    const titles = land ? TITLE_LAND : TITLE;
    const [metric, setMetric] = useState<Metric>(() => read(land));
    const change = (m: Metric) => { setMetric(m); try { localStorage.setItem(keyFor(land), m); } catch { /* storage unavailable */ } };
    const years = useMemo(() => totalsByYear(items), [items]);
    const flat = useMemo(() => routeLines(items), [items]);
    // RoutesMap follows the traced road, rail or shipping lane of each land and sea route once it is found.
    const routes = flat;
    const canonical = useMemo(() => (land ? null : computeFlightMetrics(items)), [items, land]);
    const totals = useMemo(() => journeyTotals(items), [items]);
    const best = years.reduce((a, b) => (b[metric] > a[metric] ? b : a), years[0]);
    const displayCount = canonical ? canonical.counts.flown : totals.count;
    const displayKm = canonical ? canonical.flown.km : totals.km;
    const displayMinutes = canonical ? canonical.flown.minutes : totals.minutes;
    const displayAirports = canonical ? canonical.flown.airports : totals.airports;
    const displayCarriers = canonical ? canonical.flown.carriers : totals.carriers;
    const displayCountries = canonical ? canonical.flown.countries : totals.countries;
    const earth = aroundTheWorld(displayKm);
    const carriers = useMemo(() => byCarrier(items), [items]);
    const airports = useMemo(() => byAirport(items), [items]);
    const people = useMemo(() => byPassenger(items, (id, trip) => personName(id, trip, users)), [items, users]);
    const classes = useMemo(() => byClass(items).filter(c => c.key !== 'Unknown'), [items]);
    const modes = useMemo(() => byMode(items), [items]);
    const topRoute = useMemo(() => mostFlownRoute(items), [items]);
    const co2 = useMemo(() => (land ? 0 : totalCo2(items)), [items, land]);
    const thisYear = String(new Date().getFullYear());
    const yoy = useMemo(() => {
        const last = years.length ? years[years.length - 1].year : '';
        const y = years.find(r => r.year === thisYear) ? thisYear : last;
        return { year: y, pct: comparableYearChange(items, metric, y) };
    }, [items, years, metric, thisYear]);
    const tonnes = (kg: number) => (kg >= 1000 ? `${(kg / 1000).toFixed(1)} t` : `${kg} kg`);
    const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    const hours = (v: number) => Math.round(v / 60);

    return (
        <section aria-label="Flight statistics" className="flex flex-col gap-4 rounded-rp-card bg-rp-surface p-3 rp-shadow-rest sm:p-5 lg:gap-5 lg:p-6">
            <div role="group" aria-label="Totals. Choose one to chart it per year" className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3 lg:gap-4">
                <Total
                    tone="ink" icon={Airplane} label={land ? 'Journeys' : 'Flown'} selected={metric === 'count'} onSelect={() => change('count')}
                    value={displayCount} unit={land ? (displayCount === 1 ? 'journey' : 'journeys') : displayCount === 1 ? 'flown' : 'flown'}
                    sub={[totals.upcoming > 0 ? `${totals.upcoming} upcoming` : '', (land ? plural(displayCarriers, 'operator', 'operators') : plural(displayCarriers, 'airline', 'airlines'))].filter(Boolean).join(' · ')}
                    subShort={totals.upcoming > 0 ? `${totals.upcoming} upcoming` : land ? plural(displayCarriers, 'operator', 'operators') : plural(displayCarriers, 'airline', 'airlines')}
                />
                <Total
                    tone="green" icon={Globe} label="Kilometres" selected={metric === 'km'} onSelect={() => change('km')}
                    value={displayKm} unit="km"
                    sub={[land ? plural(displayAirports, 'place', 'places') : plural(displayAirports, 'airport', 'airports'), earth >= 0.1 ? `${earth.toFixed(1)}× the Earth` : ''].filter(Boolean).join(' · ')}
                    subShort={land ? plural(displayAirports, 'place', 'places') : plural(displayAirports, 'airport', 'airports')}
                />
                <Total
                    tone="mustard" icon={Clock} label={land ? 'Hours travelling' : 'Hours in the air'} selected={metric === 'minutes'} onSelect={() => change('minutes')}
                    value={hours(displayMinutes)} unit="hours"
                    sub={plural(displayCountries, 'country', 'countries')} subShort={plural(displayCountries, 'country', 'countries')}
                />
                <Total
                    tone="rust" icon={CurrencyDollar} label="Spend" selected={metric === 'cost'} onSelect={() => change('cost')}
                    value={canonical ? canonical.costs.total : totals.cost} unit="" money
                    sub={(canonical?.costs.costBearingCount ?? totals.costBearingCount ?? 0) > 0 && (canonical?.costs.total ?? totals.cost) > 0
                        ? `${formatCurrency(Math.round((canonical?.costs.averagePerCostBearing ?? (totals.cost / Math.max(1, totals.costBearingCount || totals.count)))))} a costed ${land ? 'journey' : 'flight'}`
                        : 'No costs logged'}
                    subShort={(canonical?.costs.costBearingCount ?? totals.costBearingCount ?? 0) > 0 && (canonical?.costs.total ?? totals.cost) > 0
                        ? `${formatCurrency(Math.round((canonical?.costs.averagePerCostBearing ?? (totals.cost / Math.max(1, totals.costBearingCount || totals.count)))))} avg`
                        : 'No costs'}
                />
            </div>

            <div className="grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-6">
                <div className="flex min-w-0 flex-col gap-2 px-1">
                    <p className="text-sm text-rp-muted"><span className="rp-tabular font-medium text-rp-ink">{routes.length}</span> {routes.length === 1 ? 'route' : 'routes'} between {land ? plural(totals.airports, 'place', 'places') : plural(totals.airports, 'airport', 'airports')}</p>
                    {routes.length > 0
                        ? <RoutesMap routes={routes} maxZoom={land ? 40 : undefined} className="h-48 sm:h-60 lg:h-full lg:min-h-64" label={`Map of ${routes.length} routes between ${totals.airports} places`} />
                        : <p className="py-10 text-center text-sm text-rp-muted">{land ? 'No journeys with known places to draw.' : 'No flights with known airports to draw.'}</p>}
                </div>
                <div className="flex min-w-0 flex-col gap-2 px-1">
                    <p className="text-sm text-rp-muted"><span className="font-medium text-rp-ink">{titles[metric]}</span>{best && years.length > 1 ? ` · most in ${best.year}` : ''}</p>
                    <BarChart
                        className="h-48 lg:h-full lg:min-h-48"
                        color={metric === 'count' ? 'ink' : metric === 'km' ? 'green' : metric === 'minutes' ? 'mustard' : 'rust'}
                        label={titles[metric]}
                        format={metric === 'km' || metric === 'cost' ? (v => (v >= 10000 ? `${Math.round(v / 1000)}k` : v.toLocaleString('en-US'))) : undefined}
                        data={years.map(y => ({ label: y.year, value: metric === 'minutes' ? hours(y.minutes) : y[metric] }))}
                    />
                </div>
            </div>

            {land ? null : (
            <div className="grid gap-2 sm:grid-cols-3 sm:gap-3">
                <Fact
                    icon={ArrowUpRight} label={`${yoy.year || 'This year'} vs the year before`}
                    value={yoy.pct === null ? 'Nothing to compare' : `${yoy.pct > 0 ? '+' : ''}${yoy.pct}%`}
                    note={yoy.pct === null ? 'Needs flights in two years in a row' : `${metric === 'count' ? 'flights' : metric === 'km' ? 'kilometres' : metric === 'minutes' ? 'time in the air' : 'spend'}`}
                />
                <Fact
                    icon={Airplane} label="Most flown route"
                    value={topRoute ? `${topRoute.from} ⇄ ${topRoute.to}` : 'None yet'}
                    note={topRoute ? `${plural(topRoute.count, 'flight', 'flights')} · ${topRoute.km.toLocaleString('en-US')} km` : undefined}
                />
                <Fact
                    icon={Tree} label="Estimated CO₂"
                    value={co2 > 0 ? tonnes(co2) : 'None yet'}
                    note={co2 > 0 && totals.count > 0 ? `${tonnes(Math.round(co2 / totals.count))} a flight · ${tonnes(Math.round(co2 / Math.max(1, years.filter(y => y.count > 0).length)))} a year` : undefined}
                />
            </div>
            )}

            {!land && people.length > 0 ? <Breakdown title="Who flew" icon={Users} rows={people} unit="flights" /> : null}

            <div className="grid gap-2 sm:grid-cols-3 sm:gap-3">
                <Breakdown
                    title={land ? 'Operators' : 'Airlines'}
                    icon={Buildings}
                    rows={carriers}
                    unit={land ? 'journeys' : 'flights'}
                    onSelect={onSelectCarrier}
                    renderLeading={r => (
                        <RpCarrierLogo
                            provider={r.label}
                            fallback={land ? Train : Airplane}
                            iconClassName="text-rp-rust"
                            size="sm"
                            className="size-6 rounded-md"
                        />
                    )}
                />
                <Breakdown title={land ? 'Places' : 'Airports'} icon={Airplane} rows={airports} unit="visits" onSelect={onSelectAirport} />
                {land ? <Breakdown title="Mode" icon={Airplane} rows={modes} unit="journeys" /> : <Breakdown title="Cabin class" icon={Seat} rows={classes} unit="flights" onSelect={onSelectClass} />}
            </div>
            {land ? <FootprintStrip items={items} land /> : null}
        </section>
    );
};
