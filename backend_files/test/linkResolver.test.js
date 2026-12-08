// Short-link resolver (places/linkResolver.js, WG-05): allowlist per hop, public addresses only, hop and time limits.
// The network is faked: no request leaves the test. Links and addresses are made up.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { createLinkResolver, isPublicAddress, safeLookup } = require('../places/linkResolver');

/**
 * A fake https.request: `routes` maps a URL to { status, location } (or 'hang' / 'error'). It calls the lookup it is
 * given, like the real one does before connecting, so the address check is exercised.
 */
function fakeNetwork(routes, { addresses = { default: ['142.250.1.1'] } } = {}) {
    const calls = [];
    const lookup = (host, options, cb) => {
        const list = (addresses[host] || addresses.default).map(address => ({ address, family: address.includes(':') ? 6 : 4 }));
        setImmediate(() => cb(null, list));
    };
    const request = (url, options, onResponse) => {
        const req = new EventEmitter();
        let destroyed = false;
        req.destroy = () => { destroyed = true; };
        req.end = () => {
            calls.push({ url, headers: options.headers, method: options.method });
            const host = new URL(url).hostname;
            options.lookup(host, {}, (err) => {
                if (err) return req.emit('error', err);
                const route = routes[url];
                if (route === 'hang') return;
                if (!route || route === 'error') return req.emit('error', Object.assign(new Error('boom'), { code: 'ECONNRESET' }));
                if (destroyed) return;
                const res = new EventEmitter();
                res.statusCode = route.status;
                res.headers = route.location ? { location: route.location } : {};
                res.destroy = () => {};
                onResponse(res);
            });
        };
        return req;
    };
    return { request, lookup, calls };
}

const SHORT = 'https://maps.app.goo.gl/MadeUp123';
const PLACE = 'https://www.google.com/maps/place/Made+Up+Tower/@10.5,20.25,17z/data=!3d10.51!4d20.26';

test('a short link is followed to the Google Maps page and stops there (the page itself is never fetched)', async () => {
    const net = fakeNetwork({ [SHORT]: { status: 302, location: PLACE } });
    const resolve = createLinkResolver(net);
    assert.deepEqual(await resolve(SHORT), { url: PLACE });
    assert.deepEqual(net.calls.map(c => c.url), [SHORT]);
    assert.equal(net.calls[0].method, 'GET');
    assert.equal(net.calls[0].headers.Cookie, undefined);
    assert.equal(net.calls[0].headers.Authorization, undefined);
});

test('relative redirects, consent pages and Apple short links', async () => {
    const consent = 'https://consent.google.com/ml?continue=' + encodeURIComponent(PLACE);
    const net = fakeNetwork({
        'https://goo.gl/maps/MadeUp': { status: 301, location: '/maps/MadeUp2' },
        'https://goo.gl/maps/MadeUp2': { status: 302, location: consent },
        'https://maps.apple/p/MadeUp': { status: 302, location: 'https://maps.apple.com/place?coordinate=10.5,20.25&name=Made%20Up' },
    });
    const resolve = createLinkResolver(net);
    assert.equal((await resolve('https://goo.gl/maps/MadeUp')).url, consent);
    assert.equal((await resolve('https://maps.apple/p/MadeUp')).url, 'https://maps.apple.com/place?coordinate=10.5,20.25&name=Made%20Up');
});

test('only allowlisted HTTPS short links are opened at all', async () => {
    const net = fakeNetwork({});
    const resolve = createLinkResolver(net);
    for (const url of ['http://maps.app.goo.gl/x', 'https://example.com/x', 'https://maps.app.goo.gl:8443/x', 'https://u:p@maps.app.goo.gl/x', 'https://169.254.169.254/latest/meta-data', 'file:///etc/passwd', '']) {
        await assert.rejects(resolve(url), (e) => e.status === 400, url);
    }
    assert.equal(net.calls.length, 0);
});

test('a redirect off the map hosts is refused before it is followed', async () => {
    for (const location of ['https://evil.example/steal', 'http://www.google.com/maps/place/x', 'https://accounts.google.com/signin', 'https://127.0.0.1/maps', 'https://www.google.com.evil.example/maps/x']) {
        const net = fakeNetwork({ [SHORT]: { status: 302, location } });
        await assert.rejects(createLinkResolver(net)(SHORT), (e) => e.status === 422 && /other than a map/.test(e.message), location);
        assert.equal(net.calls.length, 1, location);
    }
});

test('hosts that resolve to private, loopback or metadata addresses are never connected to', async () => {
    for (const bad of [['10.0.0.5'], ['127.0.0.1'], ['169.254.169.254'], ['142.250.1.1', '192.168.1.10'], ['::1'], ['fd00::1'], ['::ffff:10.0.0.1'], ['::ffff:a00:1']]) {
        const net = fakeNetwork({ [SHORT]: { status: 302, location: PLACE } }, { addresses: { 'maps.app.goo.gl': bad, default: ['142.250.1.1'] } });
        await assert.rejects(createLinkResolver(net)(SHORT), (e) => e.status === 422 && /not allowed/.test(e.message), bad.join(','));
    }
});

test('loops, too many hops, non-redirects and failures end cleanly', async () => {
    const loop = fakeNetwork({ [SHORT]: { status: 302, location: 'https://maps.app.goo.gl/Other' }, 'https://maps.app.goo.gl/Other': { status: 302, location: SHORT } });
    await assert.rejects(createLinkResolver(loop)(SHORT), (e) => e.status === 422 && /too many/.test(e.message));
    assert.equal(loop.calls.length, 5);
    const page = fakeNetwork({ [SHORT]: { status: 200 } });
    await assert.rejects(createLinkResolver(page)(SHORT), (e) => e.status === 422 && /did not lead to a map/.test(e.message));
    const gone = fakeNetwork({ [SHORT]: { status: 404 } });
    await assert.rejects(createLinkResolver(gone)(SHORT), (e) => e.status === 422);
    const broken = fakeNetwork({ [SHORT]: 'error' });
    await assert.rejects(createLinkResolver(broken)(SHORT), (e) => e.status === 502);
    const slow = fakeNetwork({ [SHORT]: 'hang' });
    const started = Date.now();
    await assert.rejects(createLinkResolver({ ...slow, timeoutMs: 50 })(SHORT), (e) => e.status === 504);
    assert.ok(Date.now() - started < 1000);
    const long = fakeNetwork({ [SHORT]: { status: 302, location: `https://www.google.com/maps/place/${'x'.repeat(3000)}` } });
    await assert.rejects(createLinkResolver(long)(SHORT), (e) => e.status === 422 && /too long/.test(e.message));
});

test('public address check', () => {
    for (const a of ['142.250.1.1', '17.253.144.10', '2a00:1450:4001::200e', '::ffff:142.250.1.1']) assert.equal(isPublicAddress(a), true, a);
    for (const a of ['0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.0.1', '198.18.0.1', '224.0.0.1', '255.255.255.255',
        '::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '2001:db8::1', '::ffff:127.0.0.1', '64:ff9b::10.0.0.1', '::ffff:7f00:1', 'not-an-ip']) {
        assert.equal(isPublicAddress(a), false, a);
    }
});

test('safeLookup answers in both callback shapes and passes lookup errors on', async () => {
    const lookup = safeLookup((host, opts, cb) => cb(null, [{ address: '142.250.1.1', family: 4 }, { address: '2a00:1450::1', family: 6 }]));
    await new Promise((done) => lookup('x', {}, (err, address, family) => { assert.equal(err, null); assert.equal(address, '142.250.1.1'); assert.equal(family, 4); done(); }));
    await new Promise((done) => lookup('x', { all: true }, (err, list) => { assert.equal(list.length, 2); done(); }));
    const failing = safeLookup((host, opts, cb) => cb(Object.assign(new Error('nx'), { code: 'ENOTFOUND' })));
    await new Promise((done) => failing('x', {}, (err) => { assert.equal(err.code, 'ENOTFOUND'); done(); }));
});
