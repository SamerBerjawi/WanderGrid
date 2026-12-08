import type { Transport } from '../types';

/**
 * Aircraft-Family Cabin Layout Registry (`SEAT-01`, completes `FLT-14`).
 * Resolves labeled aircraft-family cabin templates keyed by operating aircraft family and cabin class,
 * preserves explicit user-recorded seat types over templates, supports multiple passenger seats, and
 * falls back honestly to a generic schematic when aircraft configuration is unknown.
 */

export interface SeatLayoutSpec {
    familyLabel: string;
    cabinLabel: string;
    blocks: string[][];
    basis: 'aircraft_family_template' | 'generic_schematic';
    layoutNote: string;
    aerolopaUrl: string;
}

const REGISTRY: Array<{
    match: RegExp;
    familyLabel: string;
    premium?: string[][];
    business?: string[][];
    first?: string[][];
    economy: string[][];
    note: string;
}> = [
    {
        match: /\b(A220|CS100|CS300|221\b|223\b)/i,
        familyLabel: 'Airbus A220',
        business: [['A', 'C'], ['D', 'F']],
        economy: [['A', 'B'], ['C', 'D', 'E']],
        note: 'Typical A220 2-3 asymmetrical Economy layout (or 2-2 upfront); exact airline config varies.',
    },
    {
        match: /\b(A318|A319|A320|A321|319\b|320\b|321\b|32N\b|32Q\b)/i,
        familyLabel: 'Airbus A320 family',
        business: [['A', 'C'], ['D', 'F']],
        economy: [['A', 'B', 'C'], ['D', 'E', 'F']],
        note: 'Standard 3-3 single-aisle cabin (Business may leave middle B/E blocked; A321neo LR/XLR lie-flat uses 1-1 / 2-2).',
    },
    {
        match: /\b(B?737|73H\b|738\b|73J\b|7M8\b|7M9\b)/i,
        familyLabel: 'Boeing 737 family',
        business: [['A', 'C'], ['D', 'F']],
        economy: [['A', 'B', 'C'], ['D', 'E', 'F']],
        note: 'Standard 3-3 narrow-body template (Domestic First / Euro-Business 2-2).',
    },
    {
        match: /\b(A330|A340|332\b|333\b|338\b|339\b|343\b|346\b)/i,
        familyLabel: 'Airbus A330/A340 wide-body',
        business: [['A'], ['D', 'G'], ['K']],
        premium: [['A', 'C'], ['D', 'E', 'G'], ['H', 'K']],
        economy: [['A', 'C'], ['D', 'E', 'F', 'G'], ['H', 'K']],
        note: 'Classic 2-4-2 Economy template & 1-2-1 Business pod template; high-density leisure carriers may fly 3-3-3.',
    },
    {
        match: /\b(A350|359\b|35K\b)/i,
        familyLabel: 'Airbus A350 wide-body',
        business: [['A'], ['D', 'G'], ['K']],
        premium: [['A', 'C'], ['D', 'E', 'G'], ['H', 'K']],
        economy: [['A', 'B', 'C'], ['D', 'E', 'F'], ['G', 'H', 'J']],
        note: 'Standard 3-3-3 Economy template (lettered A-C · D-F · G-J on many operators, or A-C · D-E-G · H-J-K).',
    },
    {
        match: /\b(A380|388\b)/i,
        familyLabel: 'Airbus A380 double-deck',
        first: [['A'], ['E', 'F'], ['K']],
        business: [['A'], ['D', 'G'], ['K']],
        premium: [['A', 'C'], ['D', 'E', 'F', 'G'], ['H', 'K']],
        economy: [['A', 'B', 'C'], ['D', 'E', 'F', 'G'], ['H', 'J', 'K']],
        note: 'Main deck 3-4-3 Economy template; upper deck Economy sections often feature 2-4-2.',
    },
    {
        match: /\b(B?777|772\b|773\b|77W\b|77L\b)/i,
        familyLabel: 'Boeing 777 wide-body',
        first: [['A'], ['E', 'F'], ['K']],
        business: [['A'], ['D', 'G'], ['K']],
        premium: [['A', 'C'], ['D', 'E', 'F', 'G'], ['H', 'K']],
        economy: [['A', 'B', 'C'], ['D', 'E', 'F', 'G'], ['H', 'J', 'K']],
        note: 'Modern 3-4-3 Economy (some legacy airlines keep 3-3-3); Business commonly 1-2-1.',
    },
    {
        match: /\b(B?787|788\b|789\b|78X\b)/i,
        familyLabel: 'Boeing 787 Dreamliner',
        business: [['A'], ['D', 'G'], ['K']],
        premium: [['A', 'C'], ['D', 'E', 'G'], ['H', 'K']],
        economy: [['A', 'B', 'C'], ['D', 'E', 'G'], ['H', 'J', 'K']],
        note: 'Standard 3-3-3 Economy template & 1-2-1 Business pods (2-3-2 Premium Economy).',
    },
    {
        match: /\b(E170|E175|E190|E195|ERJ|CRJ|ATR|DH8|DHC-?8|Q400)\b/i,
        familyLabel: 'Regional Jet / Turboprop',
        business: [['A'], ['D', 'F']],
        economy: [['A', 'C'], ['D', 'F']],
        note: '2-2 regional cabin template; small 50-seat CRJ/ERJ variants may feature 1-2 seating.',
    },
];

const NARROW_FALLBACK = [['A', 'B', 'C'], ['D', 'E', 'F']];
const WIDE_FALLBACK = [['A', 'B', 'C'], ['D', 'E', 'F', 'G'], ['H', 'J', 'K']];

export function seatPositionKind(letterRaw: string, blocks: string[][]): 'Window' | 'Middle' | 'Aisle' {
    const letter = letterRaw.toUpperCase();
    const bi = blocks.findIndex(b => b.includes(letter));
    if (bi < 0) return 'Middle';
    const block = blocks[bi];
    if (block.length === 1) return bi === 0 || bi === blocks.length - 1 ? 'Window' : 'Aisle';
    const at = block.indexOf(letter);
    const outerEdge = (at === 0 && bi === 0) || (at === block.length - 1 && bi === blocks.length - 1);
    if (outerEdge) return 'Window';
    if (at === 0 || at === block.length - 1) return 'Aisle';
    return 'Middle';
}

export function resolveSeatLayout(
    t: Pick<Transport, 'vehicleModel' | 'travelClass' | 'seatNumber'> & { provider?: string },
): SeatLayoutSpec {
    const model = (t.vehicleModel || '').trim();
    const cabin = t.travelClass || 'Economy';
    const m = (t.seatNumber || '').match(/(\d+)\s*([A-Za-z])/);
    const letter = m ? m[2].toUpperCase() : '';
    const entry = model ? REGISTRY.find(r => r.match.test(model)) : undefined;

    if (!entry) {
        const blocks = letter && 'GHJK'.includes(letter) ? WIDE_FALLBACK : NARROW_FALLBACK;
        return {
            familyLabel: model || 'Unspecified aircraft',
            cabinLabel: cabin,
            blocks,
            basis: 'generic_schematic',
            layoutNote: 'Schematic guide only · generic cabin layout, not aircraft-specific.',
            aerolopaUrl: 'https://www.aerolopa.com/',
        };
    }

    let blocks = entry.economy;
    if (cabin === 'First' && entry.first) blocks = entry.first;
    else if (cabin === 'Business' && entry.business) blocks = entry.business;
    else if (cabin === 'Premium Economy' && entry.premium) blocks = entry.premium;

    // If actual seat letter doesn't fit narrow/template columns (e.g. 'H'/'K' on 3-3-3 where 'J' omitted), ensure column exists cleanly
    if (letter && !blocks.some(b => b.includes(letter))) {
        if (entry.familyLabel.includes('A350') && letter === 'K') {
            blocks = [['A', 'B', 'C'], ['D', 'E', 'G'], ['H', 'J', 'K']];
        } else if (cabin === 'Business' && (blocks === entry.business)) {
            blocks = entry.economy;
        }
    }

    return {
        familyLabel: entry.familyLabel,
        cabinLabel: cabin,
        blocks,
        basis: 'aircraft_family_template',
        layoutNote: `${entry.familyLabel} (${cabin} template) · ${entry.note}`,
        aerolopaUrl: 'https://www.aerolopa.com/',
    };
}
