import React, { useEffect, useState } from 'react';
import type { StudioAdvice, StudioBrief, StudioForecastDay, StudioGuide, StudioSourceCredit } from '../../../types/tripStudio';
import type { Pick } from '../../../backend_files/tripStudio/packCore.mjs';
import { studio } from '../../../services/tripStudio';
import { formatDate } from '../../../utils/formatters';
import { ArrowSquareOut, WarningCircle } from '../../ui/hugeicons';
import { readMoreLinks } from '../../../backend_files/tripStudio/openSourcesCore.mjs';
import { cn } from '../../../utils/cn';

/**
 * A destination's outside reading (docs/TRIP_STUDIO.md section 12): UK and US travel advice for its country, the next
 * 16 days' forecast, its Wikivoyage guide, the editor's picks from the pack, and "Read more" searches on travel sites.
 * The no-key sources load from the server (cached there); without a server only the links show.
 */

const LINK = 'inline-flex min-h-11 items-center gap-1 text-sm text-rp-ink underline decoration-rp-line underline-offset-2 hover:decoration-rp-ink';

const ADVICE_TONE = (level: number | null) => (level == null ? 'bg-rp-inset/60' : level >= 3 ? 'bg-rp-rust/15' : level === 2 ? 'bg-rp-mustard/20' : 'bg-rp-inset/60');

const Advice: React.FC<{ country: string }> = ({ country }) => {
    const [data, setData] = useState<{ advice: StudioAdvice[]; sources: StudioSourceCredit[] } | null | undefined>(undefined);
    useEffect(() => { let live = true; setData(undefined); studio.advice(country).then(d => { if (live) setData(d); }).catch(() => { if (live) setData(null); }); return () => { live = false; }; }, [country]);
    if (!data?.advice.length) return null;
    return (
        <div className="flex flex-col gap-1.5">
            <h3 className="text-xs font-medium text-rp-muted">Official travel advice</h3>
            <ul className="flex flex-col gap-1.5">
                {data.advice.map(a => (
                    <li key={a.source} className={cn('flex flex-col gap-1 rounded-rp-inset p-3', ADVICE_TONE(a.level))}>
                        <p className="flex items-start gap-1.5 text-sm font-medium text-rp-ink">
                            {a.level != null && a.level >= 2 ? <WarningCircle size={16} className="mt-0.5 shrink-0" aria-hidden /> : null}
                            {a.source === 'fcdo' ? 'UK: ' : 'US: '}
                            {a.source === 'fcdo' ? (a.alerts?.length ? a.alerts.join('; ') : 'No warning against travel') : (a.level ? `Level ${a.level}, ${a.label}` : a.title)}
                        </p>
                        {a.source === 'fcdo' && a.change ? <p className="text-xs text-rp-muted">Latest change: {a.change}</p> : null}
                        {a.source === 'us-state' && a.summary ? <p className="text-xs text-rp-muted">{a.summary}</p> : null}
                        <p className="flex flex-wrap items-center gap-x-2 text-xs text-rp-muted">
                            {a.updated ? <span>Updated {formatDate(a.updated, 'medium')}</span> : null}
                            {a.url ? <a className="inline-flex min-h-11 items-center gap-1 text-rp-ink underline decoration-rp-line underline-offset-2" href={a.url} target="_blank" rel="noopener noreferrer">Read the advice <ArrowSquareOut size={12} aria-hidden /></a> : null}
                        </p>
                    </li>
                ))}
            </ul>
            <p className="text-2xs text-rp-muted">{data.sources.map(s => s.credit).join(' ')} Check before you go: advice changes.</p>
        </div>
    );
};

const Forecast: React.FC<{ destinationId: string; brief: StudioBrief }> = ({ destinationId, brief }) => {
    const [days, setDays] = useState<StudioForecastDay[] | null>(null);
    const [credit, setCredit] = useState('');
    const [unavailable, setUnavailable] = useState(false);
    useEffect(() => {
        let live = true;
        setDays(null);
        setUnavailable(false);
        studio.forecast(destinationId).then(r => {
            if (!live) return;
            if (r?.forecast?.days.length) { setDays(r.forecast.days); setCredit(r.source.credit); }
            else if (r?.status === 'unavailable') setUnavailable(true);
        }).catch(() => { if (live) setUnavailable(true); });
        return () => { live = false; };
    }, [destinationId]);
    if (unavailable) return <p className="text-xs text-rp-muted">Forecast is temporarily unavailable.</p>;
    if (!days) return null;
    const inTrip = (date: string) => !!brief.start && date >= brief.start && (!brief.end || date <= brief.end);
    return (
        <div className="flex flex-col gap-1.5">
            <h3 className="text-xs font-medium text-rp-muted">Forecast, next {days.length} days{brief.start && days.some(d => inTrip(d.date)) ? ' (your dates outlined)' : ''}</h3>
            <ol tabIndex={0} aria-label="Daily forecast" className="-mx-1 flex gap-1 overflow-x-auto rounded-xl px-1 pb-1 [scrollbar-width:none] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rp-muted">
                {days.map(d => (
                    <li key={d.date} className={cn('flex min-w-[4.25rem] flex-col items-center rounded-rp-inset bg-rp-inset/60 px-1 py-2 text-center', inTrip(d.date) && 'ring-2 ring-rp-ink')}>
                        <span className="text-2xs text-rp-muted">{formatDate(d.date, 'weekday-short')}</span>
                        <span className="rp-tabular text-sm font-medium text-rp-ink">{d.tmax != null ? `${Math.round(d.tmax)}°` : '–'}</span>
                        <span className="rp-tabular text-2xs text-rp-muted">{d.tmin != null ? `${Math.round(d.tmin)}°` : ''}</span>
                        <span className="text-2xs text-rp-ink">{d.label || ''}</span>
                        {d.precipChance != null ? <span className="rp-tabular text-2xs text-rp-muted">{d.precipChance}% rain</span> : null}
                    </li>
                ))}
            </ol>
            <p className="text-2xs text-rp-muted">{credit} A forecast, not a promise: it changes daily.</p>
        </div>
    );
};

const Guide: React.FC<{ destinationId: string }> = ({ destinationId }) => {
    const [guide, setGuide] = useState<StudioGuide | null>(null);
    const [credit, setCredit] = useState('');
    const [unavailable, setUnavailable] = useState(false);
    useEffect(() => {
        let live = true;
        setGuide(null);
        setUnavailable(false);
        studio.guide(destinationId).then(r => {
            if (!live) return;
            if (r?.guide) { setGuide(r.guide); setCredit(r.source.credit); }
            else if (r?.status === 'unavailable') setUnavailable(true);
        }).catch(() => { if (live) setUnavailable(true); });
        return () => { live = false; };
    }, [destinationId]);
    if (unavailable) return <p className="text-xs text-rp-muted">Wikivoyage guide is temporarily unavailable.</p>;
    if (!guide) return null;
    return (
        <div className="flex flex-col gap-1.5">
            <h3 className="text-xs font-medium text-rp-muted">Wikivoyage guide</h3>
            <div className="flex flex-col rounded-rp-inset bg-rp-inset/60 px-3 py-1">
                {guide.lead ? <p className="py-2 text-sm leading-relaxed text-rp-ink">{guide.lead}</p> : null}
                {guide.sections.map(s => (
                    <details key={s.title} className="border-t border-rp-line/60 first:border-t-0">
                        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-rp-ink">{s.title}</summary>
                        <p className="whitespace-pre-line pb-3 text-sm leading-relaxed text-rp-ink">{s.text}</p>
                    </details>
                ))}
            </div>
            <p className="flex flex-wrap items-center gap-x-2 text-2xs text-rp-muted">
                <span>{credit}</span>
                <a className="inline-flex min-h-11 items-center gap-1 text-xs text-rp-ink underline decoration-rp-line underline-offset-2" href={guide.url} target="_blank" rel="noopener noreferrer">Read the full guide <ArrowSquareOut size={12} aria-hidden /></a>
            </p>
        </div>
    );
};

/** Editor's picks (from the pack) and "Read more" site searches, grouped General and Blogs. Works without a server. */
export const ReadMore: React.FC<{ name: string; countryCode: string; picks?: Pick[] }> = ({ name, countryCode, picks }) => {
    const links = readMoreLinks(name, countryCode);
    const groups = ['General', 'Blogs'] as const;
    return (
        <div className="flex flex-col gap-1.5">
            {picks?.length ? (
                <>
                    <h3 className="text-xs font-medium text-rp-muted">Editor's picks</h3>
                    <ul className="flex flex-col rounded-rp-inset bg-rp-inset/60 px-3">
                        {picks.map(k => (
                            <li key={k.url} className="border-t border-rp-line/60 first:border-t-0">
                                <a className={cn(LINK, 'w-full justify-between gap-3 no-underline')} href={k.url} target="_blank" rel="noopener noreferrer">
                                    <span className="min-w-0"><span className="text-rp-muted">{k.site}: </span>{k.title}</span>
                                    <ArrowSquareOut size={14} className="shrink-0" aria-hidden />
                                </a>
                            </li>
                        ))}
                    </ul>
                </>
            ) : null}
            <h3 className="text-xs font-medium text-rp-muted">Read more about {name}</h3>
            {groups.map(g => (
                <p key={g} className="flex flex-wrap items-center gap-x-3 text-sm">
                    <span className="w-16 text-xs text-rp-muted">{g}</span>
                    {links.filter(l => l.group === g).map(l => (
                        <a key={l.id} className={LINK} href={l.url} target="_blank" rel="noopener noreferrer" aria-label={`Search ${l.name} for ${name}`}>{l.name}</a>
                    ))}
                </p>
            ))}
            <p className="text-2xs text-rp-muted">Each link searches that site; nothing from it is copied here.</p>
        </div>
    );
};

export const DestinationGuide: React.FC<{ destination: { id: string; name: string; countryCode: string; picks?: Pick[] }; brief: StudioBrief }> = ({ destination, brief }) => (
    <>
        <Advice country={destination.countryCode} />
        <Forecast destinationId={destination.id} brief={brief} />
        <Guide destinationId={destination.id} />
        <ReadMore name={destination.name} countryCode={destination.countryCode} picks={destination.picks} />
    </>
);

export default DestinationGuide;
