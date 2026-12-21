import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { ownVisitCookie, verifyAccess } from '../src/access.ts';
import { isOwnVisit } from '../../src/worker/lib.ts';

const TEAM = 'team.example.test';
const AUD = 'aud-1';
const env = { ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD };

const b64url = (bytes) => Buffer.from(bytes).toString('base64url');
const enc = (obj) => b64url(new TextEncoder().encode(JSON.stringify(obj)));

async function keyPair(kid) {
  const kp = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  return { priv: kp.privateKey, jwk: { kid, kty: jwk.kty, n: jwk.n, e: jwk.e } };
}

async function token(priv, header, payload) {
  const signing = `${enc(header)}.${enc(payload)}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', priv, new TextEncoder().encode(signing));
  return `${signing}.${b64url(sig)}`;
}

const req = (t, via = 'header') =>
  new Request('https://stats.example/', {
    headers: via === 'header' ? { 'cf-access-jwt-assertion': t } : { cookie: `a=b; CF_Authorization=${t}; c=d` },
  });

// The certs endpoint is stubbed; `served` is what it returns next.
let served = [];
let fetches = 0;
const realFetch = globalThis.fetch;
before(() => {
  globalThis.fetch = async (url) => {
    fetches += 1;
    assert.equal(url, `https://${TEAM}/cdn-cgi/access/certs`);
    return new Response(JSON.stringify({ keys: served }), { status: 200 });
  };
});
after(() => {
  globalThis.fetch = realFetch;
});

const now = () => Math.floor(Date.now() / 1000);
const k1 = await keyPair('k1');
const k2 = await keyPair('k2');
const good = { exp: now() + 600, iss: `https://${TEAM}`, aud: AUD };
const hdr = (kid) => ({ alg: 'RS256', typ: 'JWT', kid });

test('the collector knows the own-visit cookie the dashboard sets', () => {
  const cookie = ownVisitCookie('site.example');
  assert.equal(cookie, 'own_visit=1; Domain=site.example; Path=/; Max-Age=34560000; Secure; HttpOnly; SameSite=Lax');
  assert.equal(isOwnVisit(`a=b; ${cookie.split(';')[0]}`), true);
  for (const other of [null, '', 'own_visit=0', 'not_own_visit=1']) assert.equal(isOwnVisit(other), false, String(other));
});

test('DEV=1 bypasses verification; unset config refuses', async () => {
  assert.equal(await verifyAccess(req('x'), { ...env, DEV: '1' }), true);
  assert.equal(await verifyAccess(new Request('https://stats.example/'), { ...env, DEV: '1' }), true);
  assert.equal(await verifyAccess(req('x'), { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: AUD }), false);
  assert.equal(await verifyAccess(req('x'), { ACCESS_TEAM_DOMAIN: 'REPLACE_ME', ACCESS_AUD: AUD }), false);
  assert.equal(fetches, 0);
});

test('a valid RS256 token passes, from the header or the cookie, with one certs fetch', async () => {
  served = [k1.jwk];
  const t = await token(k1.priv, hdr('k1'), good);
  assert.equal(await verifyAccess(req(t), env), true);
  assert.equal(await verifyAccess(req(t, 'cookie'), env), true);
  assert.equal(await verifyAccess(new Request('https://stats.example/'), env), false);
  assert.equal(fetches, 1);
});

test('expired, wrong issuer, wrong audience, wrong alg, and tampered tokens fail', async () => {
  served = [k1.jwk];
  assert.equal(await verifyAccess(req(await token(k1.priv, hdr('k1'), { ...good, exp: now() - 1 })), env), false);
  assert.equal(await verifyAccess(req(await token(k1.priv, hdr('k1'), { ...good, iss: 'https://other.test' })), env), false);
  assert.equal(await verifyAccess(req(await token(k1.priv, hdr('k1'), { ...good, aud: 'aud-2' })), env), false);
  assert.equal(await verifyAccess(req(await token(k1.priv, hdr('k1'), { ...good, aud: ['aud-2', AUD] })), env), true);
  assert.equal(await verifyAccess(req(await token(k1.priv, { ...hdr('k1'), alg: 'none' }, good)), env), false);
  assert.equal(await verifyAccess(req(await token(k1.priv, { ...hdr('k1'), alg: 'HS256' }, good)), env), false);
  assert.equal(await verifyAccess(req(await token(k1.priv, { alg: 'RS256' }, good)), env), false);
  const t = await token(k1.priv, hdr('k1'), good);
  const [h, p, s] = t.split('.');
  assert.equal(await verifyAccess(req(`${h}.${enc({ ...good, sub: 'x' })}.${s}`), env), false);
  assert.equal(await verifyAccess(req(`${h}.${p}.${s.slice(0, -4)}AAAA`), env), false);
  assert.equal(await verifyAccess(req(`${h}.${p}`), env), false);
  assert.equal(await verifyAccess(req('not.a.jwt'), env), false);
});

test('a token signed by a key that is not published fails without a refetch inside the rate limit', async () => {
  served = [k1.jwk, k2.jwk];
  const before = fetches;
  assert.equal(await verifyAccess(req(await token(k2.priv, hdr('k2'), good)), env), false);
  assert.equal(fetches, before);
});

test('after a key rotation, a token under the new kid verifies once the rate limit allows a refetch', async () => {
  served = [k1.jwk, k2.jwk];
  const before = fetches;
  const realNow = Date.now;
  Date.now = () => realNow() + 61_000;
  try {
    assert.equal(await verifyAccess(req(await token(k2.priv, hdr('k2'), good)), env), true);
    assert.equal(fetches, before + 1);
  } finally {
    Date.now = realNow;
  }
});

test('an unknown kid does not trigger a certs fetch on every request', async () => {
  served = [k1.jwk, k2.jwk];
  const before = fetches;
  for (let i = 0; i < 5; i += 1) {
    assert.equal(await verifyAccess(req(await token(k1.priv, hdr('k9'), good)), env), false);
  }
  assert.equal(fetches, before);
});

test('an empty or failing certs response is not cached', async () => {
  const realNow = Date.now;
  Date.now = () => realNow() + 2 * 3600_000;
  try {
    served = [];
    const t = await token(k1.priv, hdr('k1'), { ...good, exp: now() + 3 * 3600 });
    assert.equal(await verifyAccess(req(t), env), false);
    served = [k1.jwk];
    assert.equal(await verifyAccess(req(t), env), true);
  } finally {
    Date.now = realNow;
  }
});
