import { describe, expect, it } from 'vitest';
import { resolveSeatLayout, seatPositionKind } from '../../utils/seatLayouts';

describe('SEAT-01 & FLT-14 aircraft-family cabin layout registry', () => {
    it('differentiates seat 12A across A320, A330, B787, and Business class templates', () => {
        const a320 = resolveSeatLayout({ vehicleModel: 'Airbus A320neo', travelClass: 'Economy', seatNumber: '12A' });
        expect(a320.basis).toBe('aircraft_family_template');
        expect(a320.blocks).toEqual([['A', 'B', 'C'], ['D', 'E', 'F']]);
        expect(seatPositionKind('A', a320.blocks)).toBe('Window');

        const a330 = resolveSeatLayout({ vehicleModel: 'Airbus A330-300', travelClass: 'Economy', seatNumber: '12A' });
        expect(a330.blocks).toEqual([['A', 'C'], ['D', 'E', 'F', 'G'], ['H', 'K']]);

        const b787 = resolveSeatLayout({ vehicleModel: 'Boeing 787-9', travelClass: 'Economy', seatNumber: '12E' });
        expect(seatPositionKind('E', b787.blocks)).toBe('Middle');

        const biz = resolveSeatLayout({ vehicleModel: 'Airbus A350-900', travelClass: 'Business', seatNumber: '4A' });
        expect(biz.blocks).toEqual([['A'], ['D', 'G'], ['K']]);
        expect(seatPositionKind('A', biz.blocks)).toBe('Window');
        expect(seatPositionKind('D', biz.blocks)).toBe('Aisle');
    });

    it('resolves A220 asymmetrical 2-3 cabin and falls back honestly on unknown aircraft', () => {
        const a220 = resolveSeatLayout({ vehicleModel: 'Airbus A220-300', travelClass: 'Economy', seatNumber: '8C' });
        expect(a220.blocks).toEqual([['A', 'B'], ['C', 'D', 'E']]);
        expect(seatPositionKind('C', a220.blocks)).toBe('Aisle');

        const unknown = resolveSeatLayout({ vehicleModel: '', travelClass: 'Economy', seatNumber: '14F' });
        expect(unknown.basis).toBe('generic_schematic');
        expect(unknown.layoutNote).toContain('Schematic guide only');
    });
});
