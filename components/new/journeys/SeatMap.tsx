import React from 'react';
import type { Transport } from '../../../types';
import { ArrowSquareOut } from '../../ui/hugeicons';
import { resolveSeatLayout, seatPositionKind } from '../../../utils/seatLayouts';
import { cn } from '../../../utils/cn';

/**
 * Aircraft-aware cabin seat guide (`SEAT-01`, completes `FLT-14`):
 * Resolves aircraft-family templates (e.g. A330 2-4-2, A350/B787 3-3-3, A320/737 3-3, Business 1-2-1),
 * displays multiple companion seats when provided, honors explicit saved seat types, links to AeroLOPA,
 * and falls back honestly when the aircraft type or operator config is unknown.
 */

export const SeatMap: React.FC<{
    t: Pick<Transport, 'seatNumber' | 'seatType' | 'travelClass' | 'vehicleModel'> & { provider?: string };
    extraSeats?: string[];
}> = ({ t, extraSeats = [] }) => {
    const parseSeat = (raw: string) => {
        const m = raw.match(/(\d+)\s*([A-Za-z])/);
        return m ? { row: parseInt(m[1], 10), letter: m[2].toUpperCase() } : null;
    };

    const main = parseSeat(t.seatNumber || '');
    if (!main) return null;

    const layout = resolveSeatLayout(t);
    const guessedKind = seatPositionKind(main.letter, layout.blocks);
    const explicitType = t.seatType;
    const rows = Array.from({ length: 5 }, (_, i) => main.row - 2 + i).filter(r => r >= 1);
    const others = extraSeats.map(parseSeat).filter((x): x is { row: number; letter: string } => x !== null);

    return (
        <div className="flex flex-col gap-2 py-2">
            <div className="flex flex-col items-center gap-3 sm:flex-row sm:justify-between">
                <div
                    role="img"
                    aria-label={`${layout.familyLabel} cabin template highlighting seat ${main.row}${main.letter}`}
                    className="flex flex-col items-center gap-1 rounded-rp-inset bg-rp-surface px-4 py-3"
                >
                    {rows.map(r => (
                        <div key={r} className="flex items-center gap-2.5">
                            {layout.blocks.map((block, bi) => (
                                <React.Fragment key={bi}>
                                    <div className="flex gap-1">
                                        {block.map(l => {
                                            const isMine = r === main.row && l === main.letter;
                                            const isOther = !isMine && others.some(o => o.row === r && o.letter === l);
                                            return (
                                                <span
                                                    key={l}
                                                    className={cn(
                                                        'flex size-6 items-center justify-center rounded-lg text-2xs font-semibold',
                                                        isMine
                                                            ? 'bg-rp-green text-rp-paper'
                                                            : isOther
                                                                ? 'bg-rp-mustard text-rp-on-mustard'
                                                                : 'bg-rp-line'
                                                    )}
                                                >
                                                    {isMine || isOther ? l : ''}
                                                </span>
                                            );
                                        })}
                                    </div>
                                    {bi === 0 ? <span className="rp-tabular w-5 text-center text-2xs text-rp-muted">{r}</span> : null}
                                </React.Fragment>
                            ))}
                        </div>
                    ))}
                </div>
                <div className="flex flex-col items-center gap-1 sm:items-end">
                    <span className="rp-tabular text-[1.75rem] leading-none font-medium text-rp-ink">{main.row}{main.letter}</span>
                    <span className="text-sm text-rp-muted">
                        {explicitType || `Est. ${guessedKind.toLowerCase()}`}
                        {t.travelClass ? ` · ${t.travelClass}` : ''}
                    </span>
                    <span className="rounded-full bg-rp-inset px-2 py-0.5 text-2xs font-medium text-rp-ink">
                        {layout.basis === 'aircraft_family_template' ? `${layout.familyLabel} template` : 'Generic schematic'}
                    </span>
                </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-rp-muted">
                <span>{layout.layoutNote}</span>
                <a
                    href={layout.aerolopaUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 font-medium text-rp-ink underline-offset-4 hover:underline"
                >
                    Verify on AeroLOPA <ArrowSquareOut size={11} aria-hidden />
                </a>
            </div>
        </div>
    );
};
