// A made-up destination pack for Trip Studio tests: invented places in a Southern-hemisphere country, so season
// windows cross the new year. Nothing here describes a real place.
const SRC = [{ id: 'editorial', fields: ['summary'], ref: 'test fixture' }];

function studioPack(overrides = {}) {
    const doc = {
        format: 'wandergrid-destination-pack',
        schema_version: '1.0.0',
        pack: {
            id: 'tp', version: '2026.01.01', title: 'Test pack', description: 'Made-up places for tests.',
            countries: ['NZ'], coverage: 'partial',
            sources: [{ id: 'editorial', name: 'Test editors', url: 'https://example.org/', license: 'editorial', retrieved: '2026-01-01' }],
        },
        destinations: [
            { id: 'tp:harbour', name: 'Harbour Town', countryCode: 'NZ', timezone: 'Pacific/Auckland', kind: 'base', lat: -41.2, lon: 174.7,
                stay: { min: 1, typical: 3, max: 5, basis: 'editorial' }, tags: ['food-markets', 'museums-art'], summary: 'An invented harbour city.', sources: SRC },
            { id: 'tp:valley', name: 'Kōwhai Valley', countryCode: 'NZ', timezone: 'Pacific/Auckland', kind: 'daytrip', lat: -41.5, lon: 175.1,
                dayTripFrom: ['tp:harbour'], tags: ['nature', 'hiking-adventure'], summary: 'An invented valley with walks.', sources: SRC },
        ],
        seasons: [
            { id: 'tp:summer-bloom', kind: 'phenology', label: 'Summer bloom', destinationIds: ['tp:valley'], confidence: 'approximate',
                window: { type: 'normal', start: '12-20', end: '01-10', spreadDays: 5 }, sources: SRC },
            { id: 'tp:fair-2027', kind: 'event', label: 'Harbour fair', destinationIds: ['tp:harbour'], confidence: 'official',
                window: { type: 'dated', ranges: [{ start: '2027-02-05', end: '2027-02-07' }] }, sources: SRC },
        ],
        places: [
            { id: 'tp:harbour:museum', destinationId: 'tp:harbour', kind: 'site', name: 'Harbour Museum', categories: ['museums-art'], summary: 'Invented museum.',
                lat: -41.21, lon: 174.71, setting: 'indoor', priority: 'iconic', duration: { min: 60, typical: 120, max: 180, basis: 'editorial' }, sources: SRC },
            { id: 'tp:harbour:market', destinationId: 'tp:harbour', kind: 'site', name: 'Night Market', categories: ['food-markets'], summary: 'Invented market.',
                lat: -41.22, lon: 174.72, setting: 'outdoor', priority: 'hidden-gem', hiddenGem: { reason: 'Locals go; it is not in guidebooks.' }, sources: SRC },
            { id: 'tp:harbour:fair', destinationId: 'tp:harbour', kind: 'event', name: 'Harbour Fair', categories: ['events-festivals'], summary: 'Invented fair.',
                priority: 'highlight', events: ['tp:fair-2027'], sources: SRC },
            { id: 'tp:valley:walk', destinationId: 'tp:valley', kind: 'site', name: 'Valley Walk', categories: ['hiking-adventure'], summary: 'Invented walk.',
                lat: -41.51, lon: 175.11, setting: 'outdoor', priority: 'highlight', sources: SRC },
            { id: 'tp:valley:bloom-walk', destinationId: 'tp:valley', kind: 'variant', parentId: 'tp:valley:walk', name: 'Summer bloom on the Valley Walk',
                categories: ['nature', 'photography'], summary: 'Invented bloom.', lat: -41.51, lon: 175.11, priority: 'highlight', seasons: ['tp:summer-bloom'], sources: SRC },
        ],
        climate: [
            { destinationId: 'tp:harbour', period: '1991-2020', kind: 'reanalysis-normal',
                months: Array.from({ length: 12 }, (_, i) => ({ tmax: 20 - Math.abs(6 - i), tmin: 10 - Math.abs(6 - i), precip: 80, wetDays: 10, daylightH: 12 })), sources: SRC },
        ],
    };
    return { ...doc, ...overrides };
}

module.exports = { studioPack };
