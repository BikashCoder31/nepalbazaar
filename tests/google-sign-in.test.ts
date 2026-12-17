import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { commissionDatabase } from './helpers/commission-database';
import { googleConfiguration } from '../lib/auth/google-oauth';
import { readGoogleLink } from '../lib/auth/google-link';
import { createHostedSessionForUser, hostedSessionCookie } from '../lib/auth/hosted-session';

const origin = 'https://shop.example.test';
const settings = { APP_ORIGIN: origin, GOOGLE_CLIENT_ID: 'fixture', GOOGLE_CLIENT_SECRET: 'fixture-only' };
const config = googleConfiguration(settings)!;

void test('Google sign-in and explicit account linking use a verified Google ID and fresh shop proof', async t => {
  const { sqlite, database: db, dispose } = await commissionDatabase({ seedSellers: false });
  t.after(dispose);
  sqlite.exec(`CREATE TABLE user_sessions(token_hash TEXT PRIMARY KEY,user_id TEXT,expires_at INTEGER,created_at INTEGER,last_seen_at INTEGER);
    CREATE TABLE user_credentials(user_id TEXT PRIMARY KEY,password_hash TEXT,password_salt TEXT,password_version INTEGER,created_at INTEGER,updated_at INTEGER)`);
  const runtime = globalThis as typeof globalThis & { googleTestBindings?: typeof settings & { DB: D1Database } };
  runtime.googleTestBindings = { ...settings, DB: db };
  const hooks = registerHooks({resolve(id, ctx, next) {
    if (id === 'cloudflare:workers') return {shortCircuit: true,
      url: 'data:text/javascript,export const env=globalThis.googleTestBindings'};
    return next(id, ctx);
  }});
  t.after(() => { hooks.deregister(); delete runtime.googleTestBindings; });
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(publicKey), alg: 'RS256', use: 'sig', kid: 'fixture' };
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let token = '';
  globalThis.fetch = async (url, init) => {
    const endpoint = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
    if (endpoint === 'https://www.googleapis.com/oauth2/v3/certs') return Response.json({ keys: [jwk] });
    assert.equal(endpoint, 'https://oauth2.googleapis.com/token');
    assert.ok(init?.body instanceof URLSearchParams);
    assert.equal(init.body.get('redirect_uri'), config.redirectUri);
    return Response.json({ id_token: token });
  };
  const start = await import('../app/api/auth/google/route');
  const callback = await import('../app/api/auth/google/callback/route');
  const link = await import('../app/api/auth/google/link/route');
  const { GoogleSignIn } = await import('../components/auth/google-sign-in');
  const globals = globalThis as unknown as { React?: typeof React };
  const originalReact = globals.React;
  globals.React = React;
  t.after(() => { if (originalReact) globals.React = originalReact; else delete globals.React; });
  // A visitor may start on a www alias. The host-only flow cookie must reach the callback.
  const button = () => renderToStaticMarkup(GoogleSignIn({ returnTo: '/sell' }));
  const html = button();
  const href = html.match(/href="([^"]+)"/)?.[1];
  assert.ok(href);
  for (const host of [origin, 'https://www.shop.example.test']) {
    const url: URL = new URL(href, host);
    assert.equal(url.origin, new URL(config.redirectUri).origin);
    assert.equal(url.pathname, '/api/auth/google');
    assert.equal(url.searchParams.get('return_to'), '/sell');
  }
  assert.equal(html.includes(settings.GOOGLE_CLIENT_SECRET), false);
  runtime.googleTestBindings.GOOGLE_CLIENT_SECRET = '';
  assert.equal(button(), '');
  runtime.googleTestBindings.GOOGLE_CLIENT_SECRET = settings.GOOGLE_CLIENT_SECRET;
  const email = 'shopper@example.test';
  async function login(sub: string, address = email, verified = true, audience = config.clientId) {
    const request = await start.GET(new Request(origin + '/api/auth/google?return_to=%2Fsell'));
    assert.equal(request.status, 302);
    const auth = new URL(request.headers.get('location')!);
    token = await new SignJWT({sub, email: address, email_verified: verified, nonce: auth.searchParams.get('nonce')})
      .setProtectedHeader({alg:'RS256',kid:jwk.kid}).setIssuedAt().setExpirationTime('2m')
      .setIssuer('https://accounts.google.com').setAudience(audience).sign(privateKey);
    const response = await callback.GET(new Request(config.redirectUri + '?code=test&state=' + auth.searchParams.get('state'),
      { headers: {cookie:request.headers.get('set-cookie')!.split(';')[0]} }));
    const cookies = response.headers.getSetCookie();
    return { location:response.headers.get('location'), signedIn:cookies.some(c=>c.startsWith('hastabazaar_session=')),
      pending:cookies.find(c=>c.startsWith('__Host-hastabazaar_google_link=') && !c.includes('Max-Age=0'))?.split(';')[0] };
  }
  assert.equal((await login('one',email,false)).signedIn, false);
  assert.equal((await login('one',email,true,'another-client')).signedIn, false);
  assert.equal(sqlite.prepare('SELECT id FROM users WHERE email=?').get(email), undefined);
  assert.equal((await login('one')).location, '/sell');
  assert.equal((await login('one')).signedIn, true);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM users WHERE email=?').get(email)?.n, 1);
  assert.equal((await login('different')).signedIn, false);
  assert.equal((await login('one','new@example.test')).signedIn, false);
  sqlite.prepare("UPDATE users SET status='suspended' WHERE email=?").run(email);
  assert.equal((await login('one')).signedIn, false);

  const address='prior@example.test';
  sqlite.prepare("INSERT INTO users(id,auth_subject,email,display_name,locale,status,created_at,updated_at) VALUES('prior','password:prior',?,'Prior','en-NP','active',1,1)").run(address);
  sqlite.exec("INSERT INTO user_roles(user_id,role,assigned_at) VALUES ('prior','customer',1)");
  const session = async (at: number) => hostedSessionCookie(await createHostedSessionForUser(db,'prior',at,{mailbox:true})).split(';')[0];
  const stale = await session(Date.now()-5000);
  const attempt = await login('two',address);
  assert.equal(attempt.signedIn,false);
  assert.match(attempt.location!,/link-google/);
  const cookie = attempt.pending!;
  const headers = new Headers({cookie});
  const proof = readGoogleLink(headers,config)!;
  assert.equal(proof.id,'prior');
  assert.equal(readGoogleLink(headers,config,proof.issued+600000),null);
  assert.equal(readGoogleLink(headers,{...config,clientId:'unrelated'}),null);
  assert.equal(readGoogleLink(new Headers({cookie:cookie+'x'}),config),null);
  const fresh = await session(Date.now());
  const confirm = (sessionCookie:string, choice='link', source=origin, confirmation=proof.confirmation) =>
    link.POST(new Request(origin+'/api/auth/google/link',{method:'POST',headers:{cookie:cookie+'; '+sessionCookie,origin:source},
      body:new URLSearchParams({confirmation,choice})}));
  const subject=()=>sqlite.prepare("SELECT auth_subject FROM users WHERE id='prior'").get()?.auth_subject;
  assert.equal((await confirm(fresh,'link','https://different.example.test')).status,403);
  assert.equal((await confirm(fresh,'link',origin,'wrong')).status,403);
  assert.equal((await confirm(fresh,'skip')).headers.get('location'),'/sell');
  assert.match((await confirm(stale)).headers.get('location')!,/failed/);
  assert.match((await confirm('')).headers.get('location')!,/failed/);
  sqlite.exec("INSERT INTO user_roles(user_id,role,assigned_at) VALUES ('prior','admin',1)");
  assert.match((await confirm(fresh)).headers.get('location')!,/failed/);
  sqlite.exec("DELETE FROM user_roles WHERE user_id='prior' AND role='admin'");
  assert.equal(subject(),'password:prior');
  assert.equal((await confirm(fresh)).headers.get('location'),'/sell');
  assert.equal(subject(),'google:two');
  assert.match((await confirm(fresh)).headers.get('location')!,/failed/);
  assert.equal((await login('two',address)).signedIn,true);
  assert.equal((await login('one',address)).signedIn,false);
  assert.equal((await login('three',address)).signedIn,false);
  assert.equal(sqlite.prepare("SELECT role FROM user_roles WHERE user_id='prior'").get()?.role,'customer');
});
