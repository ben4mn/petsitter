// Optional fleet-auth SSO. Run: npm test (node:test via tsx). No database needed: the owner lookup is stubbed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { request, type Server } from 'node:http';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
process.env.JWT_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgres://unused@127.0.0.1:1/unused';
process.env.FLEET_AUTH_PUBKEY = publicKey.export({ format: 'jwk' }).x as string;

const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url');
function mint(aud: string, { ttl = 60, now = Math.floor(Date.now() / 1000), sub = 'ben' } = {}) {
  const body = `fa1.${b64u(JSON.stringify({ v: 1, sub, iat: now, exp: now + ttl, jti: b64u(randomBytes(16)), aud }))}`;
  return `${body}.${b64u(sign(null, Buffer.from(body), privateKey))}`;
}

const HOST = 'hanna.4mn.org';
let server: Server;
let base = '';
let fa: typeof import('./index.js');

before(async () => {
  const express = (await import('express')).default;
  const cookieParser = (await import('cookie-parser')).default;
  fa = await import('./index.js');
  const { requireOwner, requireAuth, signToken } = await import('../middleware/auth.js');
  fa.setOwnerLookup(async () => ({ id: 'owner-1', email: 'owner@example.com', role: 'owner' }));
  const app = express();
  app.use(cookieParser());
  app.use(fa.fleetAuthRouter);
  app.get('/api/owner-only', requireOwner, (req: any, res) => res.json({ user: req.user }));
  app.get('/api/any', requireAuth, (req: any, res) => res.json({ user: req.user }));
  app.get('/sitter-cookie', (_req, res) => res.json({ token: signToken({ id: 's-1', email: 'sitter@example.com', role: 'sitter' }) }));
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

type Res = { status: number; headers: { get(n: string): string | null }; json(): Promise<any> };
// node:http rather than fetch, so the Host header (which the app checks the token's aud against) can be set.
function get(path: string, headers: Record<string, string> = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = request(base + path, { headers: { host: HOST, ...headers } }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () =>
        resolve({
          status: res.statusCode!,
          headers: { get: (n) => { const v = res.headers[n.toLowerCase()]; return v == null ? null : Array.isArray(v) ? v.join(', ') : String(v); } },
          json: async () => JSON.parse(body),
        }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}
const sessionCookie = (r: Res) => (r.headers.get('set-cookie') || '').match(/petsitter_auth=([^;]+)/)?.[1];

test('valid ticket starts the owner session and redirects to the return path', async () => {
  const r = await get(`/__fleet-auth/callback?ticket=${mint(HOST)}&return=${encodeURIComponent('/admin/trip?x=1')}`);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/admin/trip?x=1');
  const c = sessionCookie(r);
  assert.ok(c);
  const me = await get('/api/owner-only', { cookie: `petsitter_auth=${c}` });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).user.role, 'owner');
});

test('replayed, wrong-aud, expired, wrong-sub and cookie-aud tickets are refused', async () => {
  const t = mint(HOST);
  assert.equal((await get(`/__fleet-auth/callback?ticket=${t}`)).status, 302);
  assert.equal((await get(`/__fleet-auth/callback?ticket=${t}`)).status, 401, 'replay');
  for (const bad of [mint('other.4mn.org'), mint(HOST, { now: Math.floor(Date.now() / 1000) - 120 }), mint(HOST, { sub: 'eve' }), mint('*.4mn.org'), 'junk', '']) {
    const r = await get(`/__fleet-auth/callback?ticket=${encodeURIComponent(bad)}`);
    assert.equal(r.status, 401);
    assert.equal(sessionCookie(r), undefined);
  }
});

test('open redirects are blocked', async () => {
  for (const ret of ['https://evil.com/', '//evil.com/x', '/\\evil.com', 'evil', '']) {
    const r = await get(`/__fleet-auth/callback?ticket=${mint(HOST)}&return=${encodeURIComponent(ret)}`);
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), '/', ret);
  }
});

test('a valid fa cookie signs the owner in silently; a bad one does not', async () => {
  const r = await get('/api/owner-only', { cookie: `fa=${mint('*.4mn.org', { ttl: 600 })}` });
  assert.equal(r.status, 200);
  assert.ok(sessionCookie(r), 'normal session cookie issued');
  assert.equal((await get('/api/owner-only', { cookie: `fa=${mint('*.4mn.org', { ttl: 600 })}`, host: 'example.com' })).status, 401);
  assert.equal((await get('/api/owner-only', { cookie: `fa=${mint(HOST)}x` })).status, 401);
  assert.equal((await get('/api/owner-only')).status, 401);
});

test('login page config: enabled + an sso link back to this page', async () => {
  const j = await (await get('/api/auth/fleet?return=%2Ftoday')).json();
  assert.equal(j.enabled, true);
  assert.equal(j.ssoUrl, `https://auth.4mn.org/sso?return=${encodeURIComponent('https://hanna.4mn.org/today')}`);
  const evil = await (await get('/api/auth/fleet?return=%2F%2Fevil.com')).json();
  assert.equal(evil.ssoUrl, `https://auth.4mn.org/sso?return=${encodeURIComponent('https://hanna.4mn.org/')}`);
});

test('a sitter session is unchanged (still not owner)', async () => {
  const { token } = await (await get('/sitter-cookie')).json();
  assert.equal((await get('/api/any', { cookie: `petsitter_auth=${token}` })).status, 200);
  assert.equal((await get('/api/owner-only', { cookie: `petsitter_auth=${token}` })).status, 403);
});

test('no owner (or ambiguous owners) means no session', async () => {
  fa.setOwnerLookup(async () => null);
  try {
    assert.equal((await get(`/__fleet-auth/callback?ticket=${mint(HOST)}`)).status, 403);
    assert.equal((await get('/api/owner-only', { cookie: `fa=${mint('*.4mn.org')}` })).status, 401);
  } finally {
    fa.setOwnerLookup(async () => ({ id: 'owner-1', email: 'owner@example.com', role: 'owner' }));
  }
});

test('off by default: without FLEET_AUTH_ENABLED / FLEET_AUTH_PUBKEY nothing changes', async () => {
  const saved = process.env.FLEET_AUTH_PUBKEY;
  delete process.env.FLEET_AUTH_PUBKEY;
  delete process.env.FLEET_AUTH_ENABLED;
  try {
    assert.equal(fa.fleetAuthEnabled(), false);
    assert.equal((await get(`/__fleet-auth/callback?ticket=${mint(HOST)}`)).status, 404);
    assert.equal((await get('/api/owner-only', { cookie: `fa=${mint('*.4mn.org')}` })).status, 401);
    assert.deepEqual(await (await get('/api/auth/fleet')).json(), { enabled: false });
    process.env.FLEET_AUTH_ENABLED = '0';
    assert.equal(fa.fleetAuthEnabled(), false);
    process.env.FLEET_AUTH_ENABLED = '1';
    assert.equal(fa.fleetAuthEnabled(), true);
  } finally {
    delete process.env.FLEET_AUTH_ENABLED;
    process.env.FLEET_AUTH_PUBKEY = saved;
  }
});
