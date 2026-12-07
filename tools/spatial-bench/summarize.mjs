#!/usr/bin/env node
// Markdown tables from a results file: node summarize.mjs results/<file>.json
import { readFileSync } from 'node:fs';

const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const ms = v => (v == null ? '—' : v < 10 ? v.toFixed(2) : v < 100 ? v.toFixed(1) : Math.round(v).toLocaleString('en'));
const mb = b => (b / 1e6).toFixed(1);
const lines = [`Environment: ${report.env}. ${report.date.slice(0, 10)}. ${report.versions.stock.split(' on ')[0]}; PostGIS ${report.versions.postgis.match(/POSTGIS="([^"]+)"/)?.[1]}; shared_buffers ${report.versions.sharedBuffers}; Node ${report.versions.node}.`, ''];

for (const s of report.sizes) {
    const keys = Object.keys(s.approaches);
    const queries = [...new Set(keys.flatMap(k => Object.keys(s.approaches[k].queries)))];
    lines.push(`### ${s.size.toLocaleString('en')} places: p50 / p95 ms (errors = missing + extra vs reference)`, '');
    lines.push(`| Query | ${keys.join(' | ')} |`, `|---|${keys.map(() => '---').join('|')}|`);
    for (const q of queries) {
        lines.push(`| ${q} | ${keys.map(k => {
            const v = s.approaches[k].queries[q];
            if (!v) return '—';
            const err = (v.missing || 0) + (v.extra || 0);
            return `${ms(v.p50)} / ${ms(v.p95)}${err ? ` **(${err} err)**` : ''}`;
        }).join(' | ')} |`);
    }
    const st = s.load.stock, pg = s.load.postgis;
    lines.push('', `Load: stock insert ${ms(st.insertMs)} ms (+ H3 cells computed in Node ${ms(st.h3Ms)} ms), PostGIS insert ${ms(pg.insertMs)} ms. Table: stock ${mb(st.tableBytes)} MB (all candidate columns), PostGIS ${mb(pg.tableBytes)} MB.`, '');
    lines.push('| Index | Build ms | Size MB |', '|---|---|---|');
    for (const [name, v] of [...Object.entries(st.index), ...Object.entries(pg.index)]) lines.push(`| ${name} | ${ms(v.ms)} | ${mb(v.bytes)} |`);
    lines.push('');
}
if (report.regions) {
    const r = report.regions;
    lines.push('### Q6 region lookup (admin-1, BEL/FRA/JPN/USA)', '',
        `${r.features} regions, ${r.vertices.toLocaleString('en')} vertices, ${r.points.toLocaleString('en')} points (${r.inside.toLocaleString('en')} inside a region). Agreement JS vs PostGIS: ${r.agree}/${r.points}.`, '',
        '| | p50 ms | p95 ms | Load | Memory / storage |', '|---|---|---|---|---|',
        `| JS (bbox + ray casting, in memory) | ${ms(r.js.p50)} | ${ms(r.js.p95)} | parse ${ms(r.js.loadMs)} ms | ~${r.js.heapMB} MB heap |`,
        `| PostGIS ST_Covers + GiST | ${ms(r.postgis.p50)} | ${ms(r.postgis.p95)} | insert ${ms(r.postgis.loadMs)} ms, index ${ms(r.postgis.indexMs)} ms | ${mb(r.postgis.tableBytes)} MB on disk; ${r.postgis.invalid} invalid polygons |`, '');
}
console.log(lines.join('\n'));
