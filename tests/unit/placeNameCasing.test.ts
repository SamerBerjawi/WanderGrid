import { describe, expect, it } from 'vitest';
import { formatProperLocationName as f } from '../../services/geocoding';

describe('formatProperLocationName', () => {
    it('does not read ordinary words as codes', () => {
        expect(f('San Sebastian')).toBe('San Sebastian');
        expect(f('san sebastián, basque country, spain')).toBe('San Sebastián, Basque Country, Spain');
        expect(f('SAN SEBASTIAN')).toBe('San Sebastian');
        expect(f('New York')).toBe('New York');
        expect(f('Los Angeles')).toBe('Los Angeles');
        expect(f('La Paz')).toBe('La Paz');
        expect(f('Bad Ischl')).toBe('Bad Ischl');
        expect(f('Rio de Janeiro')).toBe('Rio de Janeiro');
        expect(f('RIO DE JANEIRO')).toBe('Rio de Janeiro');
    });

    it('capitalises each part of a hyphenated name', () => {
        expect(f('Saint-Jean-de-Luz')).toBe('Saint-Jean-de-Luz');
        expect(f('saint-jean-de-luz')).toBe('Saint-Jean-de-Luz');
    });

    it('keeps codes written as codes', () => {
        expect(f('JFK')).toBe('JFK');
        expect(f('PDL - ponta delgada airport')).toBe('PDL - Ponta Delgada Airport');
        expect(f('Ponta Delgada (PDL)')).toBe('Ponta Delgada (PDL)');
        expect(f('Ribeira Grande (CONCEIÇÃO)')).toBe('Ribeira Grande (Conceição)');
        expect(f('Portland, OR, USA')).toBe('Portland, OR, USA');
        expect(f('Washington DC')).toBe('Washington DC');
        expect(f('Lisbon, PT')).toBe('Lisbon, PT');
    });
});
