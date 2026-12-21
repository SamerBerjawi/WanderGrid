const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startTestServer } = require('../helpers/testServer');

let srv, member;

const makeSubscription = (endpoint = 'https://push.example.com/sub/1') => {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    const toB64u = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return {
        endpoint,
        keys: {
            p256dh: toB64u(ecdh.getPublicKey(null, 'uncompressed')),
            auth: toB64u(crypto.randomBytes(16)),
        },
    };
};

before(async () => {
    srv = await startTestServer();
    await srv.reset();
    member = (await srv.api('POST', '/api/auth/register', { body: { name: 'Push User', email: 'push@example.com', password: 'push-password-1' } })).json;
});

after(async () => {
    if (srv) await srv.close();
});

test('Web Push status generates VAPID keys and manages subscriptions cleanly', async () => {
    const s0 = await srv.api('GET', '/api/push/status', { token: member.token });
    assert.equal(s0.status, 200);
    assert.equal(s0.json.configured, true);
    assert.equal(s0.json.subscribed, false);
    assert.ok(typeof s0.json.publicKey === 'string' && s0.json.publicKey.length > 40);

    // Invalid endpoint (non-HTTPS) is rejected
    const bad = await srv.api('POST', '/api/push/subscribe', {
        token: member.token,
        body: { subscription: makeSubscription('http://insecure.example.com/sub') },
    });
    assert.equal(bad.status, 400);

    const sub = makeSubscription();
    const add = await srv.api('POST', '/api/push/subscribe', {
        token: member.token,
        body: { subscription: sub },
    });
    assert.equal(add.status, 200);
    assert.equal(add.json.subscribed, true);
    assert.equal(add.json.count, 1);

    const s1 = await srv.api('GET', '/api/push/status', { token: member.token });
    assert.equal(s1.json.subscribed, true);
    assert.equal(s1.json.publicKey, s0.json.publicKey, 'VAPID public key stays stable across requests');

    const del = await srv.api('DELETE', '/api/push/subscribe', {
        token: member.token,
        body: { endpoint: sub.endpoint },
    });
    assert.equal(del.status, 200);
    assert.equal(del.json.subscribed, false);
});

test('Web Push encrypts payloads and signs ES256 VAPID JWTs without external deps', () => {
    const { generateVapidKeys, encryptPushPayload, signVapidJwt, isValidSubscription } = srv.__test.push.__test;
    const keys = generateVapidKeys();
    const sub = makeSubscription();
    assert.equal(isValidSubscription(sub), true);
    const encrypted = encryptPushPayload(JSON.stringify({ title: 'Test', body: 'Hello' }), sub);
    assert.ok(Buffer.isBuffer(encrypted) && encrypted.length > 86);
    assert.equal(encrypted[20], 65, 'includes uncompressed P-256 server public key');
    const jwt = signVapidJwt(sub.endpoint, keys.publicKey, keys.privateKey, 'mailto:test@example.com');
    assert.equal(jwt.split('.').length, 3);
});
