'use strict';
/*
 * AI Governance & Security Readiness Questionnaire: web form backed by SQLite.
 * No third-party packages: node:http for the server, node:sqlite for storage.
 *
 *   PORT            port to listen on (default 8417)
 *   HOST            address to listen on (default 127.0.0.1; use 0.0.0.0 to allow other machines)
 *   DB_FILE         SQLite file (default ./data/responses.db)
 *   ADMIN_PASSWORD  enables /admin (HTTP Basic auth, any username). Admin is off when unset.
 *   BRAND_NAME      organization name shown in the header (optional)
 *   CONTACT_EMAIL   contact shown to respondents (optional)
 *   OPEN_BROWSER    set to 0 to stop the browser opening on start
 *
 * Settings can also go in a .env file next to this one, or on the command line:
 *   npm start -- --port 9000 --admin-password secret
 */
const preflight = require('./lib/preflight'); // must load first: Node version check
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { open } = require('./lib/db');
const { makeValidator, ValidationError } = require('./lib/validate');
const Rules = require('./public/rules');

const QUESTIONNAIRE = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'questionnaire.json'), 'utf8'));
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY'
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, body, headers) {
  const isBuf = Buffer.isBuffer(body) || typeof body === 'string';
  const payload = isBuf ? body : JSON.stringify(body);
  res.writeHead(status, Object.assign({}, SECURITY_HEADERS,
    isBuf ? {} : { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers || {}));
  res.end(payload);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const type = req.headers['content-type'] || '';
    if (!type.startsWith('application/json')) return reject(new HttpError(415, 'Expected application/json'));
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, 'Request too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch (e) {
        reject(new HttpError(400, 'Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function csvCell(v) {
  if (v === null || v === undefined) return '';
  let s = String(v);
  // Neutralize spreadsheet formula injection in exported text.
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toCsv(header, rows) {
  return [header.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n') + '\r\n';
}

function createApp(options) {
  const opts = Object.assign({
    dbFile: process.env.DB_FILE || path.join(__dirname, 'data', 'responses.db'),
    adminPassword: process.env.ADMIN_PASSWORD || '',
    brandName: process.env.BRAND_NAME || '',
    contactEmail: process.env.CONTACT_EMAIL || ''
  }, options || {});

  const store = open(opts.dbFile);
  const normalize = makeValidator(QUESTIONNAIRE);

  // Lookup tables for exports and reports.
  const controlById = {};
  QUESTIONNAIRE.governance.controls.forEach((c) => { controlById[c.id] = c; });
  const catById = {};
  QUESTIONNAIRE.governance.categories.forEach((c) => { catById[c.id] = c; });
  const capById = {};
  QUESTIONNAIRE.security.domains.forEach((d) => d.capabilities.forEach((c) => { capById[c.id] = Object.assign({ domain: d }, c); }));

  function requireRespondent(req, id) {
    const row = store.getRow(id);
    if (!row || !store.checkToken(row, req.headers['x-assessment-token'])) throw new HttpError(404, 'Assessment not found');
    return row;
  }

  function requireAdmin(req) {
    if (!opts.adminPassword) throw new HttpError(403, 'Admin is disabled. Set ADMIN_PASSWORD to enable it.');
    const h = req.headers.authorization || '';
    let pass = '';
    if (h.startsWith('Basic ')) {
      const decoded = Buffer.from(h.slice(6), 'base64').toString('utf8');
      pass = decoded.slice(decoded.indexOf(':') + 1);
    }
    const a = crypto.createHash('sha256').update(pass).digest();
    const b = crypto.createHash('sha256').update(opts.adminPassword).digest();
    // No WWW-Authenticate header: the admin page has its own sign-in form.
    if (!crypto.timingSafeEqual(a, b)) throw new HttpError(401, 'Authentication required');
  }

  function withSummary(state) {
    const ev = Rules.evaluate(QUESTIONNAIRE, state);
    return Object.assign({}, state, {
      progress: { complete: ev.complete, total: ev.total, done: ev.done },
      summary: { governance: ev.governance.categories, security: ev.security.domains }
    });
  }

  function listItem(row) {
    const s = store.load(row.id);
    const ev = Rules.evaluate(QUESTIONNAIRE, s);
    return {
      id: row.id, status: row.status, org: row.org_name, name: row.respondent_name, role: row.respondent_role,
      email: row.respondent_email, createdAt: row.created_at, updatedAt: row.updated_at, submittedAt: row.submitted_at,
      governance: { complete: ev.governance.complete, total: ev.governance.total },
      security: { complete: ev.security.complete, total: ev.security.total }
    };
  }

  function serveStatic(req, res, pathname) {
    let rel = pathname === '/' ? '/index.html' : pathname === '/admin' ? '/admin.html' : pathname;
    try { rel = decodeURIComponent(rel); } catch (e) { throw new HttpError(404, 'Not found'); }
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) throw new HttpError(404, 'Not found');
    let data;
    try {
      data = fs.readFileSync(file);
    } catch (e) {
      throw new HttpError(404, 'Not found');
    }
    send(res, 200, data, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
  }

  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const m = req.method;
    let match;

    if (m === 'GET' && p === '/healthz') return send(res, 200, { ok: true });

    if (m === 'GET' && p === '/api/config') {
      return send(res, 200, { brandName: opts.brandName, contactEmail: opts.contactEmail, adminEnabled: !!opts.adminPassword });
    }
    if (m === 'GET' && p === '/api/questionnaire') return send(res, 200, QUESTIONNAIRE);

    // ---- respondent API ----
    if (m === 'POST' && p === '/api/assessments') {
      const { id, token } = store.create(QUESTIONNAIRE.version);
      return send(res, 201, { id, token });
    }
    if ((match = p.match(/^\/api\/assessments\/([0-9a-f-]{36})$/))) {
      const id = match[1];
      const row = requireRespondent(req, id);
      if (m === 'GET') return send(res, 200, withSummary(store.load(id)));
      if (m === 'PUT') {
        if (row.status === 'submitted') throw new HttpError(409, 'This questionnaire has been submitted and is locked.');
        const state = normalize(await readJson(req));
        store.save(id, state);
        const saved = store.load(id);
        const ev = Rules.evaluate(QUESTIONNAIRE, saved);
        return send(res, 200, { updatedAt: saved.updatedAt, progress: { complete: ev.complete, total: ev.total, done: ev.done } });
      }
    }
    if (m === 'POST' && (match = p.match(/^\/api\/assessments\/([0-9a-f-]{36})\/submit$/))) {
      const id = match[1];
      const row = requireRespondent(req, id);
      if (row.status === 'submitted') throw new HttpError(409, 'Already submitted.');
      const state = store.load(id);
      if (!state.profile.org.trim() || !state.profile.name.trim()) {
        throw new HttpError(422, 'Organization and your name are required before submitting.');
      }
      const ev = Rules.evaluate(QUESTIONNAIRE, state);
      if (!ev.done) throw new HttpError(422, (ev.total - ev.complete) + ' item(s) still need an answer or detail.');
      const unreachable = [];
      for (const [cid, item] of Object.entries(ev.security.items)) {
        for (const k of Rules.TIER_KEYS) if (!item.available[k] && state.security[cid] && state.security[cid][k]) unreachable.push([cid, k]);
      }
      store.submit(id, unreachable);
      return send(res, 200, withSummary(store.load(id)));
    }

    // ---- admin API ----
    if (p.startsWith('/api/admin/')) {
      requireAdmin(req);
      if (m === 'GET' && p === '/api/admin/assessments') return send(res, 200, store.listRows().map(listItem));
      if ((match = p.match(/^\/api\/admin\/assessments\/([0-9a-f-]{36})$/))) {
        const id = match[1];
        if (!store.getRow(id)) throw new HttpError(404, 'Not found');
        if (m === 'GET') return send(res, 200, withSummary(store.load(id)));
        if (m === 'DELETE') { store.remove(id); return send(res, 200, { deleted: true }); }
      }
      if (m === 'POST' && (match = p.match(/^\/api\/admin\/assessments\/([0-9a-f-]{36})\/reopen$/))) {
        if (!store.getRow(match[1])) throw new HttpError(404, 'Not found');
        store.reopen(match[1]);
        return send(res, 200, { reopened: true });
      }
      if (m === 'GET' && p === '/api/admin/export.json') {
        const all = store.listRows().map((r) => withSummary(store.load(r.id)));
        return send(res, 200, JSON.stringify({ exportedAt: new Date().toISOString(), questionnaire: QUESTIONNAIRE.version, assessments: all }, null, 2), {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="assessments.json"'
        });
      }
      if (m === 'GET' && p === '/api/admin/export/governance.csv') {
        const rows = store.exportGovernance().map((r) => {
          const c = controlById[r.control_id] || {};
          const cat = catById[c.category] || {};
          return [r.assessment_id, r.status, r.org_name, r.respondent_name, r.submitted_at, cat.name, 'Govern ' + r.control_id,
            c.label, c.statement, r.answer, r.explanation, r.tool_supports, r.tool_names, r.tool_how, r.gap_plan, r.updated_at];
        });
        return send(res, 200, toCsv(['Assessment ID', 'Status', 'Organization', 'Respondent', 'Submitted', 'Category', 'Control ID',
          'Control', 'Statement', 'Answer', 'Explanation / Evidence', 'Tool supports?', 'Tool name(s)', 'How the tool supports', 'Gap or plan', 'Updated'], rows), {
          'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="governance-responses.csv"'
        });
      }
      if (m === 'GET' && p === '/api/admin/export/security.csv') {
        const tierName = { F: 'Foundation', A: 'AI', G: 'Agentic' };
        const rows = store.exportSecurity().map((r) => {
          const c = capById[r.capability_id] || { domain: {}, questions: {} };
          return [r.assessment_id, r.status, r.org_name, r.respondent_name, r.submitted_at, c.domain.name, c.label, tierName[r.tier],
            c.questions[r.tier], r.answer, r.owner, r.technology, r.note, r.updated_at];
        });
        return send(res, 200, toCsv(['Assessment ID', 'Status', 'Organization', 'Respondent', 'Submitted', 'Domain', 'Capability', 'Tier',
          'Question', 'Answer', 'Owner', 'Supporting technology', 'Note', 'Updated'], rows), {
          'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="security-responses.csv"'
        });
      }
      throw new HttpError(404, 'Not found');
    }

    if (p.startsWith('/api/')) throw new HttpError(404, 'Not found');
    if (m === 'GET' || m === 'HEAD') return serveStatic(req, res, p);
    throw new HttpError(405, 'Method not allowed');
  }

  const server = http.createServer((req, res) => {
    route(req, res).catch((err) => {
      const status = err instanceof HttpError || err instanceof ValidationError ? err.status : 500;
      if (status === 500) console.error(err);
      if (!res.headersSent) send(res, status, { error: status === 500 ? 'Server error' : err.message }, err.headers);
      else res.end();
    });
  });
  server.on('close', () => store.close());
  return server;
}

module.exports = { createApp, QUESTIONNAIRE };

function openBrowser(url) {
  const { spawn } = require('node:child_process');
  const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    const child = spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch (e) { /* no browser available: the address is printed anyway */ }
}

if (require.main === module) {
  const usedEnvFile = preflight.init(__dirname);
  const fixedPort = !!process.env.PORT;
  let port = Number(process.env.PORT) || 8417;
  // Local runs listen on this computer only; set HOST=0.0.0.0 to accept connections from other machines.
  const host = process.env.HOST || '127.0.0.1';
  const server = createApp();
  let tries = 0;
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && !fixedPort && tries < 20) {
      tries++;
      port++;
      return server.listen(port, host);
    }
    if (err.code === 'EADDRINUSE') {
      console.error('Port ' + port + ' is already in use by another program. Choose a free one, for example:');
      console.error('  npm start -- --port ' + (port + 1));
    } else if (err.code === 'EACCES') {
      console.error('Not allowed to use port ' + port + '. Choose a port above 1024, for example: npm start -- --port 8417');
    } else {
      console.error(err);
    }
    process.exit(1);
  });
  server.on('listening', () => {
    const base = 'http://' + (host === '0.0.0.0' || host === '127.0.0.1' ? 'localhost' : host) + ':' + port;
    console.log('');
    console.log('  AI Governance & Security Readiness Questionnaire is running.');
    console.log('');
    console.log('  Questionnaire:   ' + base + '/');
    console.log('  Admin dashboard: ' + (process.env.ADMIN_PASSWORD ? base + '/admin'
      : 'off (set ADMIN_PASSWORD in .env, or run: npm start -- --admin-password YOUR-PASSWORD)'));
    if (usedEnvFile) console.log('  Settings read from .env');
    console.log('');
    console.log('  Leave this window open while people use the form. Press Ctrl+C to stop.');
    console.log('');
    if (process.env.OPEN_BROWSER !== '0' && host !== '0.0.0.0' && process.env.NODE_ENV !== 'production') openBrowser(base + '/');
  });
  server.listen(port, host);
}
