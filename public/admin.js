/* Admin dashboard: list, review, reopen, delete and export questionnaire responses. */
(function () {
  'use strict';
  const { h } = window.Report;
  const SS_KEY = 'ai-readiness-admin';
  const $ = (id) => document.getElementById(id);
  let Q = null;

  function auth() {
    return 'Basic ' + btoa('admin:' + (sessionStorage.getItem(SS_KEY) || ''));
  }

  async function api(method, url, asBlob) {
    const res = await fetch(url, { method, headers: { Authorization: auth() } });
    if (res.status === 401) { sessionStorage.removeItem(SS_KEY); throw Object.assign(new Error('Wrong password.'), { status: 401 }); }
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      throw Object.assign(new Error(d.error || 'Request failed (' + res.status + ')'), { status: res.status });
    }
    return asBlob ? res.blob() : res.json();
  }

  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { t.hidden = true; }, 3200);
  }

  function fmt(ts) {
    return ts ? new Date(ts).toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
  }

  async function download(url, name) {
    try {
      const blob = await api('GET', url, true);
      const a = h('a', { href: URL.createObjectURL(blob), download: name });
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    } catch (e) { toast(e.message); }
  }

  function login(msg) {
    $('btnSignOut').hidden = true;
    const pw = h('input', { type: 'password', id: 'pw', autocomplete: 'current-password' });
    const err = h('p', { class: 'status-msg', role: 'status' }, msg || '');
    const form = h('form', { class: 'panel login' },
      h('h1', { class: 'h2' }, 'Sign in to view responses'),
      h('div', { class: 'fld' }, h('label', { class: 'fl', for: 'pw' }, 'Admin password'), pw),
      h('div', { class: 'acts' }, h('button', { type: 'submit', class: 'btn primary' }, 'Sign in')), err);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      sessionStorage.setItem(SS_KEY, pw.value);
      try { await list(); } catch (x) { err.textContent = x.message; }
    });
    const v = $('view');
    v.textContent = '';
    v.appendChild(form);
    pw.focus();
  }

  async function list() {
    const rows = await api('GET', '/api/admin/assessments');
    $('btnSignOut').hidden = false;
    const v = $('view');
    v.textContent = '';
    const submitted = rows.filter((r) => r.status === 'submitted').length;
    const tbody = h('tbody');
    rows.forEach((r) => {
      tbody.appendChild(h('tr', null,
        h('td', null, h('strong', null, r.org || '(no organization yet)'), h('div', { class: 'fine' }, r.id.slice(0, 8))),
        h('td', null, r.name || '—', r.role ? h('div', { class: 'fine' }, r.role) : null),
        h('td', null, h('span', { class: 'badge ' + r.status }, r.status === 'submitted' ? 'Submitted' : 'Draft')),
        h('td', { class: 'num' }, r.governance.complete + '/' + r.governance.total),
        h('td', { class: 'num' }, r.security.complete + '/' + r.security.total),
        h('td', null, fmt(r.updatedAt)),
        h('td', null, fmt(r.submittedAt)),
        h('td', null, h('div', { class: 'acts' },
          h('button', { type: 'button', class: 'btn', onclick: () => detail(r.id) }, 'View')))));
    });
    v.appendChild(h('section', { class: 'page' },
      h('div', { class: 'toolbar' },
        h('div', null, h('h1', null, 'Responses'), h('p', { class: 'lede' }, rows.length + ' questionnaire' + (rows.length === 1 ? '' : 's') + ', ' + submitted + ' submitted.')),
        h('div', { class: 'acts' },
          h('button', { type: 'button', class: 'btn', onclick: () => download('/api/admin/export/governance.csv', 'governance-responses.csv') }, 'Export governance (CSV)'),
          h('button', { type: 'button', class: 'btn', onclick: () => download('/api/admin/export/security.csv', 'security-responses.csv') }, 'Export security (CSV)'),
          h('button', { type: 'button', class: 'btn', onclick: () => download('/api/admin/export.json', 'assessments.json') }, 'Export all (JSON)'),
          h('button', { type: 'button', class: 'btn ghost', onclick: () => list().catch((e) => toast(e.message)) }, 'Refresh'))),
      h('div', { class: 'panel table-wrap' }, rows.length ? h('table', { class: 'admin-table' },
        h('thead', null, h('tr', null, ['Organization', 'Respondent', 'Status', 'Governance', 'Security', 'Last updated', 'Submitted', ''].map((x) => h('th', { scope: 'col' }, x)))),
        tbody) : h('p', null, 'No responses yet. Share the questionnaire link with respondents to get started.'))));
  }

  async function detail(id) {
    const s = await api('GET', '/api/admin/assessments/' + id);
    const ev = window.Rules.evaluate(Q, s);
    const v = $('view');
    v.textContent = '';
    const del = h('button', { type: 'button', class: 'btn danger', onclick: async () => {
      if (!window.confirm('Delete this questionnaire and all of its answers? This cannot be undone.')) return;
      try { await api('DELETE', '/api/admin/assessments/' + id); toast('Deleted.'); list(); } catch (e) { toast(e.message); }
    } }, 'Delete');
    const reopen = s.status === 'submitted' ? h('button', { type: 'button', class: 'btn', onclick: async () => {
      try { await api('POST', '/api/admin/assessments/' + id + '/reopen'); toast('Reopened. The respondent can edit again with their link.'); detail(id); } catch (e) { toast(e.message); }
    } }, 'Reopen for edits') : null;
    v.appendChild(h('section', { class: 'page' },
      h('div', { class: 'toolbar' },
        h('div', null, h('button', { type: 'button', class: 'link-btn', onclick: () => list() }, '‹ All responses'),
          h('h1', null, s.profile.org || '(no organization yet)'),
          h('p', { class: 'lede' }, (s.status === 'submitted' ? 'Submitted ' + fmt(s.submittedAt) : 'Draft, last updated ' + fmt(s.updatedAt)) + ' · ' + ev.complete + ' of ' + ev.total + ' complete')),
        h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn', onclick: () => window.print() }, 'Print'), reopen, del)),
      h('div', { class: 'panel' }, h('h2', { class: 'h2' }, 'Respondent'), window.Report.profile(s, Q)),
      h('div', { class: 'panel' }, h('h2', { class: 'h2' }, 'Readiness snapshot'), window.Report.summary(Q, ev)),
      h('div', { class: 'panel' }, window.Report.responses(Q, s))));
    window.scrollTo(0, 0);
  }

  async function init() {
    const [q, cfg] = await Promise.all([fetch('/api/questionnaire').then((r) => r.json()), fetch('/api/config').then((r) => r.json())]);
    Q = q;
    $('btnSignOut').addEventListener('click', () => { sessionStorage.removeItem(SS_KEY); login(); });
    if (!cfg.adminEnabled) {
      $('view').appendChild(h('div', { class: 'panel' }, h('h1', { class: 'h2' }, 'Admin is turned off'),
        h('p', null, 'Start the server with the ADMIN_PASSWORD environment variable set to enable this dashboard.')));
      return;
    }
    if (!sessionStorage.getItem(SS_KEY)) return login();
    try { await list(); } catch (e) { login(e.status === 401 ? '' : e.message); }
  }

  document.addEventListener('DOMContentLoaded', () => { init().catch((e) => toast(e.message)); });
})();
