'use strict';

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const {
    PROVIDER_REGISTRY,
    evaluateProviderState,
    createPolicyEngine,
    fetchAirportWeather,
    parseBtsOnTimeCsv,
    clearWeatherCache,
} = require('../aviationProviders.js');

describe('PROVIDER_REGISTRY and policy governor (DATA-01)', () => {
    test('defines local, open, configured, legacy, and optional paid providers with metadata', () => {
        for (const id of ['ourairports', 'openflights', 'awc_metar', 'us_bts_ontime', 'adsb_lol', 'opensky', 'adsbdb', 'aerodatabox', 'aviationstack', 'flightstats_legacy', 'flightaware_aeroapi', 'flightradar24_api']) {
            assert.ok(PROVIDER_REGISTRY[id], `missing ${id}`);
            assert.ok(PROVIDER_REGISTRY[id].license);
            assert.ok(Array.isArray(PROVIDER_REGISTRY[id].capabilities));
        }
    });

    test('paid commercial providers and legacy FlightStats default OFF', () => {
        assert.equal(evaluateProviderState('flightaware_aeroapi', { settings: {} }).state, 'disabled');
        assert.equal(evaluateProviderState('flightradar24_api', { settings: {} }).state, 'disabled');
        assert.equal(evaluateProviderState('flightstats_legacy', { settings: {}, env: {} }).state, 'disabled');
        assert.equal(evaluateProviderState('aerodatabox', { settings: {}, env: {} }).state, 'disabled');
    });

    test('configured key activates configured provider while quota exhaustion marks exhausted', async () => {
        const policy = createPolicyEngine();
        const settings = {
            aeroDataBoxApiKey: 'secret-key',
            aviationPolicy: {
                providers: {
                    aerodatabox: { enabled: true, maxDaily: 2, maxMonthly: 10 },
                },
            },
        };

        let gate = await policy.canUseProvider('aerodatabox', { settings, now: Date.parse('2026-12-08T10:00:00Z') });
        assert.equal(gate.allowed, true);
        assert.equal(gate.status.state, 'available');
        assert.equal(gate.status.remainingDay, 2);

        await policy.recordUsage('aerodatabox', { calls: 2, ok: true, now: Date.parse('2026-12-08T10:00:00Z') });
        gate = await policy.canUseProvider('aerodatabox', { settings, now: Date.parse('2026-12-08T10:05:00Z') });
        assert.equal(gate.allowed, false);
        assert.equal(gate.status.state, 'exhausted');
        assert.equal(gate.status.remainingDay, 0);
    });

    test('HTTP 401/403 errors transition adapter to blocked health state', async () => {
        const policy = createPolicyEngine();
        await policy.recordUsage('adsbdb', { calls: 1, ok: false, statusCode: 403 });
        const gate = await policy.canUseProvider('adsbdb', { settings: {} });
        assert.equal(gate.allowed, false);
        assert.equal(gate.status.state, 'blocked');
    });
});

describe('Aviation Weather Center METAR adapter (DATA-02)', () => {
    beforeEach(() => clearWeatherCache());

    test('resolves IATA -> ICAO, caches response, and attaches NOAA attribution & non-safety disclaimer', async () => {
        let hits = 0;
        const mockFetch = async (url) => {
            hits++;
            assert.match(String(url), /aviationweather\.gov\/api\/data\/metar\?ids=EBBR&format=json/);
            return {
                ok: true,
                status: 200,
                json: async () => ([{
                    obsTime: 1765188000,
                    name: 'Brussels Airport',
                    temp: 7,
                    dewp: 4,
                    wdir: 240,
                    wspd: 14,
                    visib: '10+',
                    altim: 1018,
                    fltCat: 'VFR',
                    rawOb: 'EBBR 081000Z 24014KT 9999 FEW035 07/04 Q1018',
                }]),
            };
        };

        const airportLookup = (iata) => (iata === 'BRU' ? { icao: 'EBBR', airportName: 'Brussels Airport' } : null);
        const first = await fetchAirportWeather('BRU', { fetchImpl: mockFetch, airportLookup, now: 1765188100_000 });
        assert.equal(first.ok, true);
        assert.equal(first.icao, 'EBBR');
        assert.equal(first.tempC, 7);
        assert.equal(first.flightCategory, 'VFR');
        assert.match(first.disclaimer, /informational reference/i);
        assert.equal(first.cached, false);

        const second = await fetchAirportWeather('BRU', { fetchImpl: mockFetch, airportLookup, now: 1765188200_000 });
        assert.equal(second.cached, true);
        assert.equal(hits, 1);
    });
});

describe('US DOT BTS On-Time Reporting CSV parser (DATA-02)', () => {
    const sampleCsv = [
        'FL_DATE,OP_UNIQUE_CARRIER,OP_CARRIER_FL_NUM,TAIL_NUM,ORIGIN,DEST,CRS_DEP_TIME,DEP_TIME,DEP_DELAY,WHEELS_OFF,WHEELS_ON,CRS_ARR_TIME,ARR_TIME,ARR_DELAY,CANCELLED,DIVERTED,CRS_ELAPSED_TIME,ACTUAL_ELAPSED_TIME,AIR_TIME,DISTANCE',
        '2025-11-12,DL,402,N845NW,JFK,LAX,2230,2245,15,2302,0158,0155,0210,15,0,0,385,385,356,2475',
        '2025-11-13,AA,100,N771AN,JFK,LHR,1900,,,,,1910,,,1,0,420,,,3451',
        '2025-11-14,UA,12,N670UA,EWR,SFO,0800,0810,10,0825,1135,1130,1150,20,0,1,390,400,370,2565',
    ].join('\n');

    test('parses gate-out, wheels-off, wheels-on, gate-in, rollover dates, cancellations, and diversions accurately', () => {
        const rows = parseBtsOnTimeCsv(sampleCsv);
        assert.equal(rows.length, 3);

        const dl = rows[0];
        assert.equal(dl.source, 'us_bts_ontime');
        assert.equal(dl.confidence, 'verified_observed');
        assert.equal(dl.flightIata, 'DL402');
        assert.equal(dl.tailNumber, 'N845NW');
        assert.equal(dl.departure.scheduledLocal, '2025-11-12T22:30');
        assert.equal(dl.departure.actualLocal, '2025-11-12T22:45');
        assert.equal(dl.departure.wheelsOffLocal, '2025-11-12T23:02');
        assert.equal(dl.arrival.scheduledLocal, '2025-11-13T01:55');
        assert.equal(dl.arrival.actualLocal, '2025-11-13T02:10');
        assert.equal(dl.arrival.wheelsOnLocal, '2025-11-13T01:58');
        assert.equal(dl.distanceKm, Math.round(2475 * 1.60934));

        assert.equal(rows[1].status, 'cancelled');
        assert.equal(rows[1].departure.actualLocal, null);
        assert.equal(rows[2].status, 'diverted');
    });

    test('supports filtering by carrier, flightNumber, and date', () => {
        const filtered = parseBtsOnTimeCsv(sampleCsv, { carrier: 'DL', flightNumber: '402', date: '2025-11-12' });
        assert.equal(filtered.length, 1);
        assert.equal(filtered[0].flightIata, 'DL402');
    });
});
