'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp, QUESTIONNAIRE: Q } = require('../server');

const ADMIN = 'test-admin-pw';
let server;
let base;

test.before(async () => {
  server = createApp({ dbFile: ':memory:', adminPassword: ADMIN });
  await new Promise((r) => server.listen(0, r));
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(() => new Promise((r) => server.close(r)));

async function call(method, path, { token, body, admin } = {}) {
  const headers = {};
  if (token) headers['X-Assessment-Token'] = token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (admin) headers.Authorization = 'Basic ' + Buffer.from('admin:' + admin).toString('base64');
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* CSV */ }
  return { status: res.status, json, text, headers: res.headers };
}

/** A complete set of answers: every governance control Yes with a tool, every capability Yes at all tiers. */
function fullState() {
  const governance = {};
  Q.governance.controls.forEach((c) => {
    governance[c.id] = { answer: 'yes', explanation: 'Documented policy approved by the CISO.', toolSupports: 'yes', toolNames: 'GRC tool', toolHow: 'Tracks approvals' };
  });
  const security = {};
  Q.security.domains.forEach((d) => d.capabilities.forEach((c) => {
    security[c.id] = { F: { answer: 'yes', owner: 'Security' }, A: { answer: 'yes' }, G: { answer: 'no', note: 'Planned for next year' } };
  }));
  return { lenient: false, profile: { org: 'Example Co', name: 'Pat Doe', role: 'CISO', email: 'pat@example.com', scope: 'All', concern: '', footprint: ['AI agents with tool access'] }, governance, security };
}

test('serves the questionnaire with all controls and capabilities', async () => {
  const r = await call('GET', '/api/questionnaire');
  assert.equal(r.status, 200);
  assert.equal(r.json.governance.controls.length, 19);
  assert.equal(r.json.security.domains.length, 8);
  assert.equal(r.json.security.domains.reduce((n, d) => n + d.capabilities.length, 0), 58);
});

test('a respondent can create, save, resume and submit', async () => {
  const created = await call('POST', '/api/assessments');
  assert.equal(created.status, 201);
  const { id, token } = created.json;

  // Wrong token is rejected.
  assert.equal((await call('GET', '/api/assessments/' + id, { token: 'nope' })).status, 404);

  // Incomplete submit is refused.
  const partial = fullState();
  delete partial.governance['1.1'];
  assert.equal((await call('PUT', '/api/assessments/' + id, { token, body: partial })).status, 200);
  const early = await call('POST', '/api/assessments/' + id + '/submit', { token });
  assert.equal(early.status, 422);

  // Complete and submit.
  const state = fullState();
  state.security['grc.policies'].A = { answer: 'partial' }; // closes G for this capability
  state.security['grc.policies'].G = { answer: 'yes' }; // unreachable: dropped on submit
  const saved = await call('PUT', '/api/assessments/' + id, { token, body: state });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.progress.done, true);

  const loaded = await call('GET', '/api/assessments/' + id, { token });
  assert.equal(loaded.json.profile.org, 'Example Co');
  assert.equal(loaded.json.governance['1.1'].toolNames, 'GRC tool');
  assert.equal(loaded.json.security['grc.policies'].F.owner, 'Security');

  const sub = await call('POST', '/api/assessments/' + id + '/submit', { token });
  assert.equal(sub.status, 200);
  assert.equal(sub.json.status, 'submitted');
  assert.equal(sub.json.security['grc.policies'].G, undefined);

  // Locked after submit.
  assert.equal((await call('PUT', '/api/assessments/' + id, { token, body: state })).status, 409);
});

test('rejects invalid answer values and ignores unknown questions', async () => {
  const { id, token } = (await call('POST', '/api/assessments')).json;
  const bad = await call('PUT', '/api/assessments/' + id, { token, body: { governance: { '1.1': { answer: 'maybe' } } } });
  assert.equal(bad.status, 400);
  const ok = await call('PUT', '/api/assessments/' + id, { token, body: { governance: { '99.9': { answer: 'yes' } }, security: { 'x.y': { F: { answer: 'yes' } } } } });
  assert.equal(ok.status, 200);
  const loaded = await call('GET', '/api/assessments/' + id, { token });
  assert.deepEqual(loaded.json.governance, {});
  assert.deepEqual(loaded.json.security, {});
});

test('lenient gating opens the next tier on Partially', async () => {
  const { id, token } = (await call('POST', '/api/assessments')).json;
  const s = fullState();
  Object.values(s.security).forEach((c) => { c.F.answer = 'partial'; delete c.A; delete c.G; });
  await call('PUT', '/api/assessments/' + id, { token, body: s });
  assert.equal((await call('GET', '/api/assessments/' + id, { token })).json.progress.done, true);
  s.lenient = true;
  await call('PUT', '/api/assessments/' + id, { token, body: s });
  assert.equal((await call('GET', '/api/assessments/' + id, { token })).json.progress.done, false);
});

test('admin endpoints require the password and export CSV', async () => {
  assert.equal((await call('GET', '/api/admin/assessments')).status, 401);
  assert.equal((await call('GET', '/api/admin/assessments', { admin: 'wrong' })).status, 401);
  const list = await call('GET', '/api/admin/assessments', { admin: ADMIN });
  assert.equal(list.status, 200);
  assert.ok(list.json.length >= 3);
  const submitted = list.json.find((r) => r.status === 'submitted');
  assert.equal(submitted.org, 'Example Co');

  const gov = await call('GET', '/api/admin/export/governance.csv', { admin: ADMIN });
  assert.equal(gov.status, 200);
  assert.match(gov.headers.get('content-type'), /text\/csv/);
  assert.match(gov.text, /Govern 1\.1,Legal and regulatory requirements/);
  const sec = await call('GET', '/api/admin/export/security.csv', { admin: ADMIN });
  assert.match(sec.text, /Policies, Standards & Processes/);

  const reopen = await call('POST', '/api/admin/assessments/' + submitted.id + '/reopen', { admin: ADMIN });
  assert.equal(reopen.status, 200);
  const del = await call('DELETE', '/api/admin/assessments/' + submitted.id, { admin: ADMIN });
  assert.equal(del.status, 200);
  assert.equal((await call('GET', '/api/admin/assessments/' + submitted.id, { admin: ADMIN })).status, 404);
});

test('admin is disabled without a password', async () => {
  const s = createApp({ dbFile: ':memory:', adminPassword: '' });
  await new Promise((r) => s.listen(0, r));
  const res = await fetch('http://127.0.0.1:' + s.address().port + '/api/admin/assessments');
  assert.equal(res.status, 403);
  await new Promise((r) => s.close(r));
});

test('static files are served and path traversal is blocked', async () => {
  const home = await call('GET', '/');
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal((await call('GET', '/../server.js')).status, 404);
  assert.equal((await call('GET', '/%2e%2e/server.js')).status, 404);
});
