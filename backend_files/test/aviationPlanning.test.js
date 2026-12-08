'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { findDestinationGateways, compareItineraryPatterns } = require('../aviationPlanning.js');

describe('aviationPlanning (INTEG-03)', () => {
  it('resolves nearby airports from memoryAirports and estimates heuristic transfer times', () => {
    const memoryAirports = new Map([
      ['HND', { iata: 'HND', icao: 'RJTT', airport_name: 'Tokyo Haneda', city_name: 'Tokyo', country_code: 'JP', lat: 35.5494, lng: 139.7798, type: 'large_airport' }],
      ['NRT', { iata: 'NRT', icao: 'RJAA', airport_name: 'Tokyo Narita', city_name: 'Narita', country_code: 'JP', lat: 35.7647, lng: 140.3864, type: 'large_airport' }],
    ]);

    const gateways = findDestinationGateways({ lat: 35.6762, lng: 139.6503, memoryAirports, radiusKm: 150, limit: 5 });
    assert.equal(gateways.length, 2);
    assert.equal(gateways[0].iata, 'HND');
    assert.equal(gateways[0].transferBasis, 'heuristic_distance_estimate');
    assert.ok(gateways[0].distanceKm < gateways[1].distanceKm);
  });

  it('compares BRU -> HND / ICN -> BRU open-jaw vs return without fabricating schedules or fares', () => {
    const memoryAirports = new Map([
      ['BRU', { iata: 'BRU', airport_name: 'Brussels', city_name: 'Brussels', country_code: 'BE', lat: 50.9014, lng: 4.4844 }],
      ['HND', { iata: 'HND', airport_name: 'Tokyo Haneda', city_name: 'Tokyo', country_code: 'JP', lat: 35.5494, lng: 139.7798 }],
      ['ICN', { iata: 'ICN', airport_name: 'Incheon', city_name: 'Seoul', country_code: 'KR', lat: 37.4602, lng: 126.4407 }],
    ]);

    const cmp = compareItineraryPatterns({
      home: { iata: 'BRU' },
      destinations: [{ iata: 'HND', label: 'Tokyo' }, { iata: 'ICN', label: 'Seoul' }],
      preferences: { stroller: true },
      memoryAirports,
    });

    assert.equal(cmp.faresAvailable, false);
    assert.equal(cmp.scheduleCoverage, 'estimated_geometry');
    assert.ok(cmp.recommendedPattern === 'open_jaw' || cmp.recommendedPattern === 'reverse_open_jaw');
    const ret = cmp.options.find(o => o.pattern === 'return');
    const oj = cmp.options.find(o => o.pattern === 'open_jaw');
    assert.ok(ret.backtrackingKm > 1000);
    assert.equal(oj.backtrackingKm, 0);
  });

  it('rejects out-of-range coordinates safely', () => {
    assert.throws(() => findDestinationGateways({ lat: 190, lng: 0 }), /Invalid coordinates/);
    assert.throws(() => compareItineraryPatterns({ home: { iata: 'BRU', lat: 50.9, lng: 4.48 }, destinations: [] }), /1 to 12 items/);
  });
});
