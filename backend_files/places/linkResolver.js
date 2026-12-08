'use strict';
// Short map links (WG-05): maps.app.goo.gl, goo.gl/maps and maps.apple links carry no place until they are expanded,
// and the page CSP keeps the browser from fetching other sites, so one server route follows their redirects.
//
// Safety (docs/WANDERGRID_MASTER_ROADMAP.md, WG-05; tested in test/linkResolver.test.js):
//  - HTTPS only, default port, no credentials; the first URL must be on the short-link allowlist and every redirect
//    must stay on Google's or Apple's map hosts (captureCore.mjs isResolvableStart / isAllowedRedirect);
//  - each host's DNS answers must all be public: the check runs inside the connection's own lookup, so the address
//    checked is the address connected to (no gap for DNS rebinding);
//  - at most 5 redirects, 5 s in all, no cookies, no request body, nothing of the page is read: only the final URL is
//    returned, and the app reads that URL with the same parser as a pasted link. Nothing is scraped.
const https = require('https');
const dns = require('dns');
const net = require('net');
const rateLimit = require('express-rate-limit');

const coreModule = import('./captureCore.mjs');

const MAX_HOPS = 5;
const TIMEOUT_MS = 5000;

// Addresses no public map host lives at: this-network, private, shared, loopback, link-local (cloud metadata),
// test, benchmark, multicast and reserved ranges, and their IPv6 counterparts.
const blocked = new net.BlockList();
for (const [addr, prefix] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
    ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
    ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(addr, prefix, 'ipv4');
for (const [addr, prefix] of [
    ['::', 128], ['::1', 128], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 23], ['2001:db8::', 32], ['2002::', 16],
    ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
]) blocked.addSubnet(addr, prefix, 'ipv6');

/** Whether an address is one the resolver may connect to. IPv4 inside IPv6 (mapped or NAT64) is checked as IPv4. */
function isPublicAddress(address) {
    const family = net.isIP(address);
    if (!family) return false;
    if (family === 4) return !blocked.check(address, 'ipv4');
    const lower = address.toLowerCase();
    const embedded = /^(?:::ffff:(?:0:)?|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (embedded) return isPublicAddress(embedded[1]);
    const hexMapped = /^(?:::ffff:(?:0:)?|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
    if (hexMapped) {
        const hi = parseInt(hexMapped[1], 16), lo = parseInt(hexMapped[2], 16);
        return isPublicAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    return !blocked.check(address, 'ipv6');
}

class ResolveError extends Error {
    constructor(status, message) { super(message); this.status = status; }
}

/** A DNS lookup that fails unless every answer is a public address. */
function safeLookup(lookup) {
    return (hostname, options, callback) => {
        if (typeof options === 'function') { callback = options; options = {}; }
        lookup(hostname, { ...(typeof options === 'object' ? options : { family: options }), all: true }, (err, addresses) => {
            if (err) return callback(err);
            const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: net.isIP(addresses) }];
            if (!list.length || !list.every((a) => isPublicAddress(a.address))) {
                const e = new Error(`${hostname} does not resolve to a public address`);
                e.code = 'EBLOCKEDADDRESS';
                return callback(e);
            }
            if (options && options.all) return callback(null, list);
            return callback(null, list[0].address, list[0].family);
        });
    };
}

/**
 * Makes a resolver. `request` and `lookup` are injectable for tests (defaults: https.request, dns.lookup).
 * `resolve(url)` returns the first URL that no longer needs expanding, or throws a ResolveError.
 */
function createLinkResolver({ request = https.request, lookup = dns.lookup, timeoutMs = TIMEOUT_MS, maxHops = MAX_HOPS } = {}) {
    const lookupPublic = safeLookup(lookup);

    const hop = (url, deadline) => new Promise((resolve, reject) => {
        const remaining = deadline - Date.now();
        if (remaining <= 0) return reject(new ResolveError(504, 'The link took too long to open'));
        let settled = false;
        const done = (fn, value) => { if (!settled) { settled = true; clearTimeout(timer); fn(value); } };
        const req = request(url, {
            method: 'GET',
            lookup: lookupPublic,
            headers: { 'User-Agent': 'WanderGrid link resolver', Accept: 'text/html' },
            agent: false,
        }, (res) => {
            const location = res.headers && res.headers.location;
            res.destroy();
            done(resolve, { status: res.statusCode, location: typeof location === 'string' ? location : null });
        });
        const timer = setTimeout(() => {
            req.destroy();
            done(reject, new ResolveError(504, 'The link took too long to open'));
        }, remaining);
        req.on('error', (err) => {
            if (err && err.code === 'EBLOCKEDADDRESS') return done(reject, new ResolveError(422, 'This link points to an address that is not allowed'));
            return done(reject, new ResolveError(502, 'The link could not be opened'));
        });
        req.end();
    });

    return async function resolve(input) {
        const core = await coreModule;
        const start = String(input || '').trim();
        if (!core.isResolvableStart(start)) throw new ResolveError(400, 'Only short Google Maps and Apple Maps links are expanded here');
        const deadline = Date.now() + timeoutMs;
        let url = start;
        for (let hops = 0; ; hops++) {
            if (!core.needsResolving(url)) return { url };
            if (hops >= maxHops) throw new ResolveError(422, 'The link redirects too many times');
            const { status, location } = await hop(url, deadline);
            if (!(status >= 300 && status < 400) || !location) throw new ResolveError(422, 'The link did not lead to a map');
            let next;
            try { next = new URL(location, url).toString(); } catch { throw new ResolveError(422, 'The link did not lead to a map'); }
            if (next.length > core.CAPTURE_LIMITS.url) throw new ResolveError(422, 'The link leads to an address that is too long');
            if (!core.isAllowedRedirect(next)) throw new ResolveError(422, 'The link leads somewhere other than a map');
            url = next;
        }
    };
}

// The route reads the resolver from here, so the API tests can swap in a fake network.
const state = { resolve: createLinkResolver() };

/** POST /api/places/resolve-link { url } → { url, link }: the expanded URL and what parseMapLink reads from it. */
function registerLinkRoute(app, { sendError }) {
    const limiter = rateLimit({
        windowMs: 60 * 1000,
        limit: 20,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        keyGenerator: (req) => `user:${req.user && req.user.id}`,
        validate: { keyGeneratorIpFallback: false },
        message: { error: 'Too many links at once. Wait a minute and try again.' },
    });
    app.post('/api/places/resolve-link', limiter, async (req, res) => {
        if (!req.user) return res.status(401).json({ error: 'Sign in first' });
        const url = req.body && typeof req.body === 'object' ? req.body.url : undefined;
        if (typeof url !== 'string' || !url.trim()) return res.status(400).json({ error: 'url is required' });
        try {
            const { parseMapLink } = await coreModule;
            const result = await state.resolve(url);
            const link = parseMapLink(result.url);
            res.json({ url: result.url, link });
        } catch (err) {
            if (err instanceof ResolveError) return res.status(err.status).json({ error: err.message });
            sendError(res, err, 502, 'The link could not be opened');
        }
    });
}

module.exports = { createLinkResolver, registerLinkRoute, isPublicAddress, safeLookup, ResolveError, state };
