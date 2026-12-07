#!/usr/bin/env node
// WanderGrid spatial benchmark (roadmap WG-02). See README.md.
//
//   node run.mjs --stock postgres://bench:bench@localhost:55432/bench --postgis postgres://bench:bench@localhost:55433/bench \
//                --sizes 10000,100000,1000000 --env "sandbox, 2 CPU / 4 GB per container" --out results/sandbox.json
//
// Options: --queries N (query points, default 200), --cold "<shell command that restarts both databases>",
//          --boundaries <cache dir> (default ./.cache), --no-regions.
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import pg from 'pg';
import { APPROACHES, postgis, stock } from './approaches.mjs';
import { percentile } from './geo.mjs';
import { generatePlaces, generateQueries } from './generate.mjs';
import { compare, gridOf, referenceCorridor, referenceRadius, referenceViewport } from './reference.mjs';
import { loadBoundaries, regionPoints, runRegions } from './regions.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
    return acc;
}, []));
const sizes = String(args.sizes || '10000,100000,1000000').split(',').map(Number);
const env = args.env || 'unlabelled environment';
const out = args.out || `results/run-${new Date().toISOString().slice(0, 10)}.json`;
const log = (...m) => console.error(new Date().toISOString().slice(11, 19), ...m);

const connect = async url => { const c = new pg.Client({ connectionString: url }); c.on('error', () => {}); await c.connect(); return c; };
let dbs = { stock: await connect(args.stock), postgis: await connect(args.postgis) };
const reconnect = async () => {
    await Promise.allSettled(Object.values(dbs).map(c => c.end()));
    for (let i = 0; ; i++) {
        try { dbs = { stock: await connect(args.stock), postgis: await connect(args.postgis) }; return; } catch (e) { if (i > 60) throw e; await new Promise(r => setTimeout(r, 1000)); }
    }
};

const versions = {
    stock: (await dbs.stock.query('SELECT version() AS v')).rows[0].v,
    postgis: (await dbs.postgis.query('SELECT postgis_full_version() AS v')).rows[0].v,
    sharedBuffers: (await dbs.stock.query('SHOW shared_buffers')).rows[0].shared_buffers,
    node: process.version,
};
const report = { env, date: new Date().toISOString(), versions, sizes: [] };

const timed = async fn => { const t = performance.now(); const r = await fn(); return [r, performance.now() - t]; };
const stat = times => ({ n: times.length, p50: percentile(times, 50), p95: percentile(times, 95), max: Math.max(...times) });

for (const size of sizes) {
    log(`== ${size.toLocaleString('en')} places`);
    const P = generatePlaces(size);
    const Q = generateQueries(P);
    Q.points = Q.points.slice(0, Number(args.queries || 200));
    let t = performance.now();
    const ref = referenceRadius(P, Q.points, Q.radii, Q.k);
    const refProbe = referenceRadius(P, Q.probes.map(p => [p[0], p[1]]), [300], 0);
    const refView = referenceViewport(P, Q.viewports);
    const grid = gridOf(P);
    const refCorr = Q.routes.map(route => Q.buffers.map(b => referenceCorridor(P, grid, route.line, b)));
    log(`reference answers in ${Math.round(performance.now() - t)} ms`);

    await stock.setup(dbs.stock); await postgis.setup(dbs.postgis);
    const load = { stock: await stock.load(dbs.stock, P), postgis: await postgis.load(dbs.postgis, P) };
    log('loaded', JSON.stringify({ stockInsert: Math.round(load.stock.insertMs), postgisInsert: Math.round(load.postgis.insertMs) }));

    const result = { size, load, approaches: {} };
    for (const ap of APPROACHES) {
        const db = () => dbs[ap.db];
        const r = { label: ap.label, queries: {} };
        const record = (name, times, errors) => { r.queries[name] = { ...stat(times), ...errors }; };
        // Warm-up: one pass of the 2 km radius (or the corridors for corridor-only approaches).
        if (ap.radius) for (const [la, lo] of Q.points.slice(0, 50)) await ap.radius(db(), la, lo, 2000);

        if (ap.radius) {
            for (const [ri, radius] of Q.radii.entries()) {
                const times = []; const err = { missing: 0, extra: 0, ties: 0 };
                for (const [qi, [la, lo]] of Q.points.entries()) {
                    const [got, ms] = await timed(() => ap.radius(db(), la, lo, radius));
                    times.push(ms);
                    const c = compare(ref[qi].byRadius[ri].ids, got);
                    err.missing += c.missing; err.extra += c.extra;
                }
                record(`Q1 radius ${radius / 1000} km`, times, err);
            }
            const times = []; const err = { missing: 0, extra: 0, ties: 0 };
            for (const [qi, [la, lo, id]] of Q.probes.entries()) {
                const [got, ms] = await timed(() => ap.radius(db(), la, lo, 300));
                times.push(ms);
                const c = compare(refProbe[qi].byRadius[0].ids.filter(x => x !== id), got.filter(x => x !== id));
                err.missing += c.missing; err.extra += c.extra;
            }
            record('Q5 duplicates 300 m', times, err);
        }
        if (ap.viewport) {
            const times = []; const err = { missing: 0, extra: 0, ties: 0 };
            for (const [vi, v] of Q.viewports.entries()) {
                const [got, ms] = await timed(() => ap.viewport(db(), v));
                times.push(ms);
                const c = compare(refView[vi], got); err.missing += c.missing; err.extra += c.extra;
            }
            record('Q2 viewport', times, err);
        }
        if (ap.corridor) {
            for (const [bi, buffer] of Q.buffers.entries()) {
                const times = []; const err = { missing: 0, extra: 0, ties: 0 };
                for (const [ri, route] of Q.routes.entries()) {
                    const [got, ms] = await timed(() => ap.corridor(db(), route.line, buffer));
                    times.push(ms);
                    const c = compare(refCorr[ri][bi], got); err.missing += c.missing; err.extra += c.extra;
                }
                record(`Q3 corridor ${buffer / 1000} km`, times, err);
            }
        }
        if (ap.knn) {
            const times = []; const err = { missing: 0, extra: 0, ties: 0 };
            for (const [qi, [la, lo]] of Q.points.entries()) {
                const [got, ms] = await timed(() => ap.knn(db(), la, lo, Q.k));
                times.push(ms);
                // Compare by distance rank: the k-th distance must match (ids may differ only on exact ties).
                const want = ref[qi].knn.slice(0, Q.k), kth = want[want.length - 1].d;
                const wrong = got.filter(g => g.d > kth + 1e-3).length + Math.max(0, want.length - got.length);
                err.missing += wrong;
            }
            record('Q4 nearest 10', times, err);
        }
        // Cold: restart the databases, then the first 20 radius-2 km queries.
        if (args.cold && ap.radius) {
            execSync(args.cold, { stdio: 'ignore' });
            await reconnect();
            const times = [];
            for (const [la, lo] of Q.points.slice(50, 70)) times.push((await timed(() => ap.radius(dbs[ap.db], la, lo, 2000)))[1]);
            record('cold radius 2 km (first 20 after restart)', times, {});
        }
        result.approaches[ap.key] = r;
        log(ap.key, Object.entries(r.queries).map(([k, v]) => `${k}: p50 ${v.p50?.toFixed(2)} ms${v.missing || v.extra ? ` ERR ${v.missing}/${v.extra}` : ''}`).join(' | '));
    }
    report.sizes.push(result);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(report, null, 2));
}

if (!args['no-regions']) {
    log('== Q6 regions');
    const heapBefore = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    const features = await loadBoundaries(args.boundaries || '.cache');
    const parse = { ms: performance.now() - t0, heapMB: Math.round((process.memoryUsage().heapUsed - heapBefore) / 1e6) };
    report.regions = await runRegions(dbs.postgis, features, regionPoints(features, 10000));
    report.regions.js = { ...report.regions.js, loadMs: parse.ms, heapMB: parse.heapMB };
    log(JSON.stringify(report.regions));
}
writeFileSync(out, JSON.stringify(report, null, 2));
await Promise.allSettled(Object.values(dbs).map(c => c.end()));
log(`results in ${out}`);
