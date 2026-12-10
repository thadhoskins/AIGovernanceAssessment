/*
 * Hosted version of the questionnaire, for a claude.ai artifact page.
 * Answers live in the page's database (the `db` capability), one set of documents per person:
 *   assessments/<userId>  status, profile and progress counts
 *   gov/<userId>          governance answers
 *   sec/<userId>          security answers
 * Each person reads and writes only their own; the owner and editors read all of them (see the declared rules).
 */
{
  'use strict';
  const { h } = window.Report;
  const Rules = window.Rules;
  const $ = (id) => document.getElementById(id);

  let Q = null;
  let db = null;
  let user = null;
  let uid = null;
  let canAdmin = false;
  let canWriteG = null;
  let S = null;
  let pages = [];
  let pageIdx = 0;
  const cardSync = [];

  // ---------- small helpers ----------
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { t.hidden = true; }, 3600);
  }
  function fmt(ts) {
    return ts ? new Date(ts).toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
  }
  function withTimeout(promise, ms, what) {
    let timer;
    return Promise.race([promise, new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error(what + ' is taking too long. Check your connection and try again.'), { code: 'timeout' })), ms); })])
      .finally(() => clearTimeout(timer));
  }
  function dbMessage(e) {
    if (!e) return 'Something went wrong.';
    if (e.code === 'invalid_argument') return 'You don’t have permission to save answers here. Ask the questionnaire’s owner for Contributor access.';
    if (e.code === 'quota_exceeded') return 'The questionnaire’s storage is full. Contact its owner.';
    if (e.code === 'revoked' || e.code === 'not_granted') return 'This page lost its connection to storage. Reload the page.';
    return e.message || 'Something went wrong. Try again.';
  }
  function showMessage(title, text) {
    $('view').textContent = '';
    $('view').appendChild(h('section', { class: 'page welcome' }, h('div', { class: 'panel' }, h('h1', { class: 'h2' }, title), h('p', null, text))));
  }
  let uidN = 0;
  const nextId = (p) => p + '-' + (++uidN);

  /** Drops empty strings and empty objects so stored documents stay small. */
  function compact(v) {
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') {
      const out = {};
      for (const k in v) {
        const c = compact(v[k]);
        if (c === '' || c === undefined || c === null) continue;
        if (typeof c === 'object' && !Array.isArray(c) && !Object.keys(c).length) continue;
        out[k] = c;
      }
      return out;
    }
    return v;
  }
  function clone(v) { return JSON.parse(JSON.stringify(v || {})); }

  // ---------- storage ----------
  const refs = () => ({ a: db.doc('assessments/' + uid), g: db.doc('gov/' + uid), s: db.doc('sec/' + uid) });

  function assessmentDoc() {
    const ev = Rules.evaluate(Q, S);
    return {
      version: Q.version, status: S.status, lenient: !!S.lenient, profile: compact(S.profile),
      startedAt: S.startedAt, updatedAt: S.updatedAt, submittedAt: S.submittedAt || null,
      progress: { governance: ev.governance.complete, security: ev.security.complete, complete: ev.complete, total: ev.total }
    };
  }

  let saveTimer = 0;
  let saving = null;
  const dirty = new Set();
  function setSaveState(text, warn) {
    const el = $('saveState');
    el.textContent = text;
    el.classList.toggle('warn', !!warn);
  }
  function changed(kind) {
    if (S.status === 'submitted') return;
    dirty.add(kind || 'a');
    dirty.add('a');
    setSaveState('Unsaved changes');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 900);
    refresh();
  }
  /** Writes each changed document once, one write at a time. */
  async function flush() {
    clearTimeout(saveTimer);
    if (saving) { await saving; if (!dirty.size) return; }
    if (!dirty.size) return;
    const kinds = Array.from(dirty);
    dirty.clear();
    S.updatedAt = new Date().toISOString();
    setSaveState('Saving…');
    const r = refs();
    saving = (async () => {
      try {
        if (kinds.includes('g')) await r.g.set({ governance: compact(S.governance), updatedAt: S.updatedAt });
        if (kinds.includes('s')) await r.s.set({ security: compact(S.security), updatedAt: S.updatedAt });
        await r.a.set(assessmentDoc());
        setSaveState(dirty.size ? 'Unsaved changes' : 'Saved ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
      } catch (e) {
        kinds.forEach((k) => dirty.add(k));
        setSaveState('Not saved', true);
        toast(dbMessage(e));
        if (e && e.code === 'unavailable') saveTimer = setTimeout(flush, 4000 + Math.random() * 2000);
        throw e;
      } finally {
        saving = null;
      }
    })();
    return saving.catch(() => {});
  }
  window.addEventListener('beforeunload', (e) => { if (dirty.size) { flush(); e.preventDefault(); e.returnValue = ''; } });

  // ---------- form controls, navigation and question cards (same as the self-hosted form) ----------
  function radios(name, options, value, onPick, labelledBy) {
    const fs = h('div', { class: 'opts', role: 'radiogroup', 'aria-labelledby': labelledBy });
    options.forEach((o) => {
      const id = nextId('o');
      const input = h('input', { type: 'radio', name, id, value: o.v, class: 'sr-input' });
      if (value === o.v) input.checked = true;
      input.addEventListener('change', () => onPick(o.v));
      fs.appendChild(h('span', { class: 'opt opt-' + o.v }, input, h('label', { for: id, title: o.help || null }, o.label)));
    });
    return fs;
  }
  function setRadios(group, value) {
    group.querySelectorAll('input').forEach((i) => { i.checked = i.value === value; });
  }
  function textField(label, value, onInput, opts) {
    const o = opts || {};
    const id = nextId('f');
    const input = o.multiline
      ? h('textarea', { id, rows: o.rows || 3, maxlength: o.max || 3000, placeholder: o.placeholder })
      : h('input', { id, type: o.type || 'text', maxlength: o.max || 200, placeholder: o.placeholder, autocomplete: o.autocomplete || 'off' });
    input.value = value || '';
    input.addEventListener('input', () => onInput(input.value));
    const lab = h('label', { for: id, class: 'fl' }, label);
    const wrap = h('div', { class: 'fld' + (o.wide ? ' wide' : '') }, h('div', { class: 'fl-row' }, lab, o.tag ? h('em', { class: 'tag ' + (o.tag === 'Required' ? 'req' : '') }, o.tag) : null), input, o.hint ? h('p', { class: 'hint' }, o.hint) : null);
    wrap.input = input;
    wrap.label = lab;
    return wrap;
  }

  // ---------- pages ----------
  function pageCounts(ev, p) {
    if (p.type === 'gov') {
      const ids = Q.governance.controls.filter((c) => c.category === p.cat.id).map((c) => c.id);
      return [ids.filter((id) => ev.governance.items[id].complete).length, ids.length];
    }
    if (p.type === 'sec') {
      const ids = p.dom.capabilities.map((c) => c.id);
      return [ids.filter((id) => ev.security.items[id].complete).length, ids.length];
    }
    return null;
  }

  function renderNav(ev) {
    const nav = $('sidenav');
    nav.textContent = '';
    let group = null;
    let list = null;
    pages.forEach((p, i) => {
      if (p.group !== group) {
        group = p.group;
        let gc = '';
        if (group === 'AI Governance') gc = ev.governance.complete + '/' + ev.governance.total;
        if (group === 'AI Security') gc = ev.security.complete + '/' + ev.security.total;
        nav.appendChild(h('div', { class: 'nav-group' }, h('span', null, group), gc ? h('span', { class: 'num' }, gc) : null));
        list = h('ul');
        nav.appendChild(list);
      }
      const c = pageCounts(ev, p);
      const done = c && c[0] === c[1];
      const btn = h('button', { type: 'button', class: 'nav-item' + (done ? ' done' : ''), 'aria-current': i === pageIdx ? 'page' : null, onclick: () => go(i) },
        h('span', { class: 'nav-label' }, p.short || p.title), c ? h('span', { class: 'nav-count num' }, c[0] + '/' + c[1]) : null);
      list.appendChild(h('li', null, btn));
    });
  }

  function govPage(p) {
    const ctrls = Q.governance.controls.filter((c) => c.category === p.cat.id);
    return h('section', { class: 'page' },
      h('div', { class: 'page-head' }, h('div', { class: 'eyebrow' }, 'AI Governance · NIST AI RMF Govern ' + p.cat.id), h('h1', null, p.cat.name), h('p', { class: 'lede' }, p.cat.statement)),
      ctrls.map(govCard));
  }

  function statusPill() {
    return h('span', { class: 'status-pill' });
  }
  function setStatus(pill, state, text) {
    pill.className = 'status-pill st-' + state;
    pill.textContent = text;
  }

  function govCard(c) {
    const r = S.governance[c.id] || (S.governance[c.id] = {});
    const domId = 'gov-' + c.id.replace('.', '-');
    const qid = nextId('q');
    const pill = statusPill();
    const need = h('p', { class: 'need' });

    const why = textField('Why do you feel this control is met?', r.explanation, (v) => { r.explanation = v; changed('g'); },
      { multiline: true, tag: 'Required', hint: c.evidence[0] ? 'Consider: ' + c.evidence[0] : null, wide: true });
    const toolLab = nextId('tl');
    const toolGroup = radios(domId + '-tool', [{ v: 'yes', label: 'Yes' }, { v: 'no', label: 'No' }], r.toolSupports,
      (v) => { r.toolSupports = v; changed('g'); }, toolLab);
    const toolNames = textField('Tool(s)', r.toolNames, (v) => { r.toolNames = v; changed('g'); }, { placeholder: 'Name the tool or platform', max: 300, tag: 'Required' });
    const toolHow = textField('How does it support this control?', r.toolHow, (v) => { r.toolHow = v; changed('g'); }, { placeholder: 'For example, tracks approvals or stores evidence', max: 1000 });
    const toolFields = h('div', { class: 'grid2' }, toolNames, toolHow);
    const live = h('div', { class: 'reveal' }, why,
      h('div', { class: 'fld' }, h('div', { class: 'fl-row' }, h('span', { class: 'fl', id: toolLab }, 'Is a tool helping you meet this control?'), h('em', { class: 'tag req' }, 'Required')), toolGroup),
      toolFields);
    const gap = textField('What is the gap, or is anything planned?', r.gapPlan, (v) => { r.gapPlan = v; changed('g'); }, { multiline: true, rows: 2, tag: 'Optional', wide: true });
    const no = h('div', { class: 'reveal' }, gap);

    const ansGroup = radios(domId, Q.governance.answers, r.answer, (v) => { r.answer = v; sync(); changed('g'); }, qid);

    function sync(ev) {
      live.hidden = !(r.answer === 'yes' || r.answer === 'somewhat');
      no.hidden = r.answer !== 'no';
      toolFields.hidden = r.toolSupports !== 'yes';
      why.label.textContent = r.answer === 'somewhat' ? 'What is in place, and what is still missing?' : 'Why do you feel this control is met?';
      if (ev) {
        const it = ev.governance.items[c.id];
        if (it.complete) setStatus(pill, 'done', 'Complete');
        else if (it.answered) setStatus(pill, 'need', 'Needs detail');
        else setStatus(pill, 'none', 'Not answered');
        need.hidden = it.complete || !it.answered;
        need.textContent = it.answered && !it.complete ? 'Still needed: ' + it.missing.join(', ') + '.' : '';
      }
    }
    sync();
    cardSync.push(sync);

    return h('article', { class: 'card', id: domId },
      h('div', { class: 'card-head' }, h('span', { class: 'cid' }, 'Govern ' + c.id), h('h2', { class: 'card-title' }, c.label), pill),
      h('p', { class: 'about' }, c.about),
      h('div', { class: 'question' },
        h('p', { class: 'q', id: qid }, c.statement, h('span', { class: 'q-sub' }, ' Does this describe your organization today?')),
        ansGroup),
      live, no, need,
      h('details', { class: 'guide' }, h('summary', null, 'Guidance from the NIST AI RMF Playbook'),
        h('div', { class: 'guide-body' },
          h('div', null, h('h3', { class: 'h4' }, 'Suggested actions'), h('ul', null, c.actions.map((x) => h('li', null, x)))),
          h('div', null, h('h3', { class: 'h4' }, 'Evidence to consider'), h('ul', null, c.evidence.map((x) => h('li', null, x)))))));
  }

  // ---------- Security ----------
  function secPage(p) {
    const d = p.dom;
    return h('section', { class: 'page' },
      h('div', { class: 'page-head' }, h('div', { class: 'eyebrow' }, 'AI Security · ' + d.kind), h('h1', null, d.name), h('p', { class: 'lede' }, d.tagline),
        h('p', { class: 'ask' }, h('small', null, 'The question this area answers'), d.primary),
        h('p', { class: 'fine' }, 'Each tier opens when the one before it is answered ' + (S.lenient ? 'Yes or Partially' : 'Yes') + '. You can change this on the About you page.')),
      d.capabilities.map(secCard));
  }

  function secCard(c) {
    const ans = S.security[c.id] || (S.security[c.id] = {});
    const domId = 'sec-' + c.id.replace('.', '-');
    const pill = statusPill();
    const segs = h('span', { class: 'segs', 'aria-hidden': 'true' }, Q.security.tiers.map(() => h('i')));
    const tierEls = {};
    const lenientText = () => (S.lenient ? 'Yes or Partially' : 'Yes');

    Q.security.tiers.forEach((t, i) => {
      const r = ans[t.id] || {};
      const qid = nextId('q');
      const group = radios(domId + '-' + t.id, Q.security.answers, r.answer, (v) => {
        (ans[t.id] = ans[t.id] || {}).answer = v;
        sync();
        changed('s');
      }, qid);
      const owner = textField('Owner', r.owner, (v) => { (ans[t.id] = ans[t.id] || {}).owner = v; changed('s'); }, { max: 200 });
      const tech = textField('Supporting technology', r.technology, (v) => { (ans[t.id] = ans[t.id] || {}).technology = v; changed('s'); }, { max: 300 });
      const meta = h('div', { class: 'grid2 meta' }, owner, tech);
      const note = textField('Note', r.note, (v) => { (ans[t.id] = ans[t.id] || {}).note = v; changed('s'); }, { multiline: true, rows: 2, max: 800, placeholder: 'Add context to your answer (optional)', wide: true });
      note.hidden = !r.note;
      const noteBtn = h('button', { type: 'button', class: 'link-btn', onclick: () => { note.hidden = false; noteBtn.hidden = true; note.input.focus(); } }, '+ Add a note');
      noteBtn.hidden = !!r.note;
      const gateMsg = h('p', { class: 'gate-msg' });
      const fieldset = h('fieldset', { class: 'tier-fs' },
        h('legend', { class: 'sr' }, t.name + ' tier'),
        h('p', { class: 'q', id: qid }, c.questions[t.id]),
        group, meta, noteBtn, note);
      const el = h('div', { class: 'tier', 'data-tier': t.id },
        h('div', { class: 'tier-head' }, h('span', { class: 'tier-name' }, t.name), h('span', { class: 'tier-sub' }, t.sub)),
        fieldset, i ? gateMsg : null);
      tierEls[t.id] = { el, fieldset, group, meta, owner, tech, gateMsg, prev: Q.security.tiers[i - 1] };
    });

    function sync(ev) {
      const a = {};
      Rules.TIER_KEYS.forEach((k) => { if (ans[k] && ans[k].answer) a[k] = ans[k].answer; });
      const av = Rules.availableTiers(a, S.lenient);
      Rules.TIER_KEYS.forEach((k) => {
        const t = tierEls[k];
        const open = av[k];
        t.el.classList.toggle('locked', !open);
        t.fieldset.disabled = !open;
        if (t.prev) t.gateMsg.textContent = open ? '' : 'Opens when the ' + t.prev.name + ' question is answered ' + lenientText() + '.';
        if (t.prev) t.gateMsg.hidden = open;
        t.meta.hidden = !open || !a[k];
        const inPlace = a[k] === 'yes' || a[k] === 'partial';
        t.owner.input.placeholder = inPlace ? 'Team or role responsible' : 'Who should own or answer this?';
        t.tech.input.placeholder = inPlace ? 'Tools or platforms that support it' : 'Tools you use or are considering';
      });
      if (ev) {
        const it = ev.security.items[c.id];
        if (it.complete) setStatus(pill, 'done', 'Complete');
        else if (it.answered) setStatus(pill, 'need', 'In progress');
        else setStatus(pill, 'none', 'Not answered');
        Array.from(segs.children).forEach((s, i) => {
          const k = Rules.TIER_KEYS[i];
          s.className = !av[k] ? 'off' : a[k] ? 'v-' + a[k] : '';
        });
      }
    }
    sync();
    cardSync.push(sync);

    return h('article', { class: 'card', id: domId },
      h('div', { class: 'card-head' }, h('h2', { class: 'card-title' }, c.label), segs, pill),
      h('p', { class: 'about' }, c.description),
      h('details', { class: 'guide' }, h('summary', null, 'Why it matters and what good looks like'),
        h('div', { class: 'guide-body' },
          h('div', null, h('h3', { class: 'h4' }, 'Why it matters'), h('p', null, c.why)),
          h('div', null, h('h3', { class: 'h4' }, 'What good looks like'), h('ul', null, c.good.map((x) => h('li', null, x)))))),
      h('div', { class: 'tiers' }, Q.security.tiers.map((t) => tierEls[t.id].el)));
  }

  // ---------- Review ----------

  // ---------- pages ----------
  function buildPages() {
    pages = [{ id: 'about', type: 'about', title: 'About you', group: 'Start' }];
    Q.governance.categories.forEach((c) => pages.push({ id: 'govern-' + c.id, type: 'gov', cat: c, title: 'Govern ' + c.id + ': ' + c.name, short: c.name, group: 'AI Governance' }));
    Q.security.domains.forEach((d) => pages.push({ id: 'security-' + d.id, type: 'sec', dom: d, title: d.name, short: d.name.replace(/ \(.*\)$/, ''), group: 'AI Security' }));
    pages.push({ id: 'review', type: 'review', title: 'Review & submit', group: 'Finish' });
    if (canAdmin) pages.push({ id: 'responses', type: 'admin', title: 'All responses', group: 'Owner' });
  }

  function refresh() {
    const ev = Rules.evaluate(Q, S);
    $('progBar').style.width = (100 * ev.complete / ev.total) + '%';
    $('progText').textContent = ev.complete + ' of ' + ev.total + ' complete';
    if (!$('sidenav').hidden) renderNav(ev);
    cardSync.forEach((fn) => fn(ev));
    return ev;
  }

  function go(i, focusId) {
    flush();
    pageIdx = Math.max(0, Math.min(pages.length - 1, i));
    if (location.hash !== '#' + pages[pageIdx].id) history.replaceState(null, '', '#' + pages[pageIdx].id);
    document.body.classList.remove('nav-open');
    $('btnNav').setAttribute('aria-expanded', 'false');
    renderPage();
    if (focusId) {
      const el = document.getElementById(focusId);
      if (el) { el.scrollIntoView({ block: 'start' }); const f = el.querySelector('input,textarea'); if (f) f.focus({ preventScroll: true }); return; }
    }
    window.scrollTo(0, 0);
    $('main').focus({ preventScroll: true });
  }
  window.addEventListener('hashchange', () => {
    if (!pages.length) return;
    const i = pages.findIndex((p) => '#' + p.id === location.hash);
    if (i >= 0 && i !== pageIdx) go(i);
  });

  function pager() {
    const prev = pages[pageIdx - 1];
    const next = pages[pageIdx + 1];
    if (pages[pageIdx].type === 'admin') return h('span');
    return h('div', { class: 'pager' },
      prev ? h('button', { type: 'button', class: 'btn', onclick: () => go(pageIdx - 1) }, '‹ ' + (prev.short || prev.title)) : h('span'),
      next && next.type !== 'admin' ? h('button', { type: 'button', class: 'btn primary', onclick: () => go(pageIdx + 1) }, (next.short || next.title) + ' ›') : null);
  }

  function renderPage() {
    cardSync.length = 0;
    const view = $('view');
    view.textContent = '';
    const p = pages[pageIdx];
    const locked = S.status === 'submitted';
    $('sidenav').hidden = locked && !canAdmin;
    $('shell').classList.toggle('no-nav', locked && !canAdmin);
    if (locked && p.type !== 'admin') { view.appendChild(submittedPage()); refresh(); return; }
    if (p.type === 'about') view.appendChild(aboutPage());
    else if (p.type === 'gov') view.appendChild(govPage(p));
    else if (p.type === 'sec') view.appendChild(secPage(p));
    else if (p.type === 'review') view.appendChild(reviewPage());
    else view.appendChild(adminPage());
    view.appendChild(pager());
    refresh();
  }

  // ---------- About ----------
  function aboutPage() {
    const p = S.profile;
    const set = (k) => (v) => { p[k] = v; changed('a'); };
    const chips = h('div', { class: 'chips', role: 'group', 'aria-labelledby': 'fp-lab' });
    Q.footprintOptions.forEach((opt) => {
      const id = nextId('fp');
      const cb = h('input', { type: 'checkbox', id, class: 'sr-input' });
      cb.checked = p.footprint.includes(opt);
      cb.addEventListener('change', () => {
        p.footprint = cb.checked ? p.footprint.concat(opt) : p.footprint.filter((x) => x !== opt);
        changed('a');
      });
      chips.appendChild(h('span', { class: 'chip-opt' }, cb, h('label', { for: id }, opt)));
    });
    const gate = radios('gate', [{ v: 'strict', label: 'Yes only' }, { v: 'lenient', label: 'Yes or Partially' }],
      S.lenient ? 'lenient' : 'strict', (v) => { S.lenient = v === 'lenient'; changed('a'); }, 'gate-lab');

    return h('section', { class: 'page' },
      h('div', { class: 'page-head' }, h('div', { class: 'eyebrow' }, 'Start'), h('h1', null, 'About you and how to answer'),
        h('p', { class: 'lede' }, 'Two parts: ' + Q.governance.controls.length + ' AI governance controls from the NIST AI RMF Govern function, and ' +
          Q.security.domains.reduce((n, d) => n + d.capabilities.length, 0) + ' AI security capabilities across ' + Q.security.domains.length +
          ' domains, each asked at three tiers. Answers save automatically as you go.')),
      h('div', { class: 'panel' },
        h('h2', { class: 'h2' }, 'Organization details'),
        h('div', { class: 'grid2' },
          textField('Organization name', p.org, set('org'), { tag: 'Required', autocomplete: 'organization' }),
          textField('Your name', p.name, set('name'), { tag: 'Required', autocomplete: 'name' }),
          textField('Title / role', p.role, set('role'), { autocomplete: 'organization-title' }),
          textField('Email address', p.email, set('email'), { type: 'email', autocomplete: 'email' }),
          textField('Scope: which AI systems, business units, or teams do your answers cover?', p.scope, set('scope'), { multiline: true, rows: 2, max: 1000, wide: true }),
          h('div', { class: 'fld wide' }, h('span', { class: 'fl', id: 'fp-lab' }, 'Where is AI in use today? Select all that apply.'), chips),
          textField('What is your top AI security concern right now?', p.concern, set('concern'), { multiline: true, rows: 2, max: 2000, tag: 'Optional', wide: true }))),
      h('div', { class: 'grid2 how-grid' },
        h('div', { class: 'panel' }, h('h2', { class: 'h2' }, 'How to answer'),
          h('h3', { class: 'h3' }, 'AI Governance'),
          h('ul', { class: 'how' }, Q.governance.answers.map((a) => h('li', null, h('b', null, a.label), h('span', null, a.help)))),
          h('p', { class: 'fine' }, 'For Yes or Somewhat, explain what is in place and say whether a tool supports the control. For No, describe the gap or any plans.'),
          h('h3', { class: 'h3' }, 'AI Security'),
          h('ul', { class: 'how' }, Q.security.answers.map((a) => h('li', null, h('b', null, a.label), h('span', null, a.help)))),
          h('p', { class: 'fine' }, 'Each capability has a Foundation, AI, and Agentic question. Answer for your whole organization; if practice differs between teams, choose the less mature answer and add a note.')),
        h('div', { class: 'panel' }, h('h2', { class: 'h2' }, 'Settings and privacy'),
          h('span', { class: 'fl', id: 'gate-lab' }, 'In AI Security, the next tier opens when the previous one is answered'),
          gate,
          h('p', { class: 'fine' }, 'Tiers build on each other: the AI question opens after the Foundation question, and the Agentic question after the AI question.'),
          h('h3', { class: 'h3' }, 'Where your answers go'),
          h('p', { class: 'fine' }, 'Answers are saved to this page’s database under your Claude account, so you can close the page and pick up where you left off on any device. The questionnaire’s owner and editors can see your answers and when you saved them; other respondents cannot.'))));
  }

  function reviewPage() {
    const ev = Rules.evaluate(Q, S);
    const missingProfile = [];
    if (!S.profile.org.trim()) missingProfile.push('Organization name');
    if (!S.profile.name.trim()) missingProfile.push('Your name');

    const todo = h('div', { class: 'todo' });
    if (missingProfile.length) {
      todo.appendChild(h('div', { class: 'todo-group' }, h('h3', { class: 'h3' }, 'About you'),
        h('ul', null, h('li', null, h('button', { type: 'button', class: 'link-btn', onclick: () => go(0) }, missingProfile.join(' and ')), ' required.'))));
    }
    pages.forEach((p, i) => {
      let items = [];
      if (p.type === 'gov') {
        items = Q.governance.controls.filter((c) => c.category === p.cat.id && !ev.governance.items[c.id].complete).map((c) => {
          const it = ev.governance.items[c.id];
          return h('li', null, h('button', { type: 'button', class: 'link-btn', onclick: () => go(i, 'gov-' + c.id.replace('.', '-')) }, 'Govern ' + c.id + ' ' + c.label), ': needs ' + it.missing.join(', ') + '.');
        });
      } else if (p.type === 'sec') {
        items = p.dom.capabilities.filter((c) => !ev.security.items[c.id].complete).map((c) => {
          const it = ev.security.items[c.id];
          const names = it.missing.map((k) => Q.security.tiers.find((t) => t.id === k).name);
          return h('li', null, h('button', { type: 'button', class: 'link-btn', onclick: () => go(i, 'sec-' + c.id.replace('.', '-')) }, c.label), ': ' + names.join(', ') + ' question' + (names.length > 1 ? 's' : '') + ' unanswered.');
        });
      }
      if (!items.length) return;
      const c = pageCounts(ev, p);
      const untouched = p.type === 'gov'
        ? Q.governance.controls.filter((x) => x.category === p.cat.id).every((x) => !ev.governance.items[x.id].answered)
        : p.dom.capabilities.every((x) => !ev.security.items[x.id].answered);
      if (untouched) {
        items = [h('li', null, h('button', { type: 'button', class: 'link-btn', onclick: () => go(i) }, 'Not started'), ': ' + c[1] + ' item' + (c[1] > 1 ? 's' : '') + ' to answer.')];
      }
      todo.appendChild(h('div', { class: 'todo-group' }, h('h3', { class: 'h3' }, p.title), h('ul', null, items)));
    });

    const ready = ev.done && !missingProfile.length;
    const msg = h('p', { class: 'status-msg', role: 'status', 'aria-live': 'polite' });
    const confirmBox = h('div', { class: 'confirm', hidden: true },
      h('p', null, 'Submit now? Your answers will be locked and sent for review.'),
      h('div', { class: 'acts' },
        h('button', { type: 'button', class: 'btn primary', onclick: doSubmit }, 'Yes, submit'),
        h('button', { type: 'button', class: 'btn', onclick: () => { confirmBox.hidden = true; submitBtn.hidden = false; } }, 'Cancel')));
    const submitBtn = h('button', { type: 'button', class: 'btn primary big', disabled: !ready, onclick: () => { submitBtn.hidden = true; confirmBox.hidden = false; } }, 'Submit questionnaire');

    async function doSubmit() {
      confirmBox.hidden = true;
      msg.textContent = 'Submitting…';
      try {
        await submit();
        renderPage();
        window.scrollTo(0, 0);
      } catch (e) {
        msg.textContent = dbMessage(e);
        submitBtn.hidden = false;
      }
    }

    return h('section', { class: 'page' },
      h('div', { class: 'page-head' }, h('div', { class: 'eyebrow' }, 'Finish'), h('h1', null, 'Review & submit'),
        h('p', { class: 'lede' }, ready ? 'Everything is answered. Review your snapshot below, then submit.' : (ev.total - ev.complete) + ' of ' + ev.total + ' items still need an answer or detail.')),
      h('div', { class: 'panel' }, h('h2', { class: 'h2' }, 'Your readiness snapshot'), window.Report.summary(Q, ev)),
      todo.childNodes.length ? h('div', { class: 'panel' }, h('h2', { class: 'h2' }, 'Still to do'), todo) : null,
      h('div', { class: 'panel submit-panel' }, submitBtn, confirmBox, msg,
        h('p', { class: 'fine' }, 'Responses are self-reported and preliminary. They support planning conversations and do not replace a formal security assessment.')));
  }


  // ---------- submit ----------
  async function submit() {
    const ev = Rules.evaluate(Q, S);
    if (!ev.done || !S.profile.org.trim() || !S.profile.name.trim()) throw new Error('Some items still need an answer.');
    // Drop answers to tiers the gating left closed.
    for (const [cid, item] of Object.entries(ev.security.items)) {
      for (const k of Rules.TIER_KEYS) if (!item.available[k] && S.security[cid]) delete S.security[cid][k];
    }
    await flush();
    S.status = 'submitted';
    S.submittedAt = new Date().toISOString();
    dirty.add('g'); dirty.add('s'); dirty.add('a');
    await flush();
    if (dirty.size) { S.status = 'draft'; S.submittedAt = null; throw new Error('Could not submit. Check your connection and try again.'); }
  }

  function submittedPage() {
    const ev = Rules.evaluate(Q, S);
    setSaveState('Submitted');
    return h('section', { class: 'page' },
      h('div', { class: 'page-head' }, h('div', { class: 'eyebrow' }, 'Submitted'), h('h1', null, 'Thank you'),
        h('p', { class: 'lede' }, 'You submitted this questionnaire on ' + fmt(S.submittedAt) + '. Your answers are locked; ask the questionnaire’s owner to reopen it if something needs to change.')),
      h('div', { class: 'panel' }, h('h2', { class: 'h2' }, 'Respondent'), window.Report.profile(S, Q)),
      h('div', { class: 'panel' }, h('h2', { class: 'h2' }, 'Readiness snapshot'), window.Report.summary(Q, ev)),
      h('div', { class: 'panel' }, window.Report.responses(Q, S)));
  }

  // ---------- owner: all responses ----------
  function stateFrom(a, g, s) {
    const ad = (a && a.exists && a.data()) || {};
    const gd = (g && g.exists && g.data()) || {};
    const sd = (s && s.exists && s.data()) || {};
    const p = Object.assign({ org: '', name: '', role: '', email: '', scope: '', concern: '', footprint: [] }, clone(ad.profile));
    return {
      status: ad.status === 'submitted' ? 'submitted' : 'draft', lenient: !!ad.lenient, profile: p,
      startedAt: ad.startedAt || null, updatedAt: ad.updatedAt || null, submittedAt: ad.submittedAt || null,
      governance: clone(gd.governance), security: clone(sd.security)
    };
  }

  function csvCell(v) {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCsv(rows) { return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'; }

  function govCsv(all) {
    const rows = [['Respondent ID', 'Status', 'Organization', 'Respondent', 'Submitted', 'Category', 'Control ID', 'Control', 'Statement', 'Answer', 'Explanation / Evidence', 'Tool supports?', 'Tool name(s)', 'How the tool supports', 'Gap or plan']];
    all.forEach(({ id, st }) => Q.governance.controls.forEach((c) => {
      const r = st.governance[c.id];
      if (!r) return;
      const cat = Q.governance.categories.find((x) => x.id === c.category);
      rows.push([id, st.status, st.profile.org, st.profile.name, st.submittedAt, cat.name, 'Govern ' + c.id, c.label, c.statement, r.answer, r.explanation, r.toolSupports, r.toolNames, r.toolHow, r.gapPlan]);
    }));
    return toCsv(rows);
  }
  function secCsv(all) {
    const rows = [['Respondent ID', 'Status', 'Organization', 'Respondent', 'Submitted', 'Domain', 'Capability', 'Tier', 'Question', 'Answer', 'Owner', 'Supporting technology', 'Note']];
    all.forEach(({ id, st }) => Q.security.domains.forEach((d) => d.capabilities.forEach((c) => Q.security.tiers.forEach((t) => {
      const r = (st.security[c.id] || {})[t.id];
      if (!r) return;
      rows.push([id, st.status, st.profile.org, st.profile.name, st.submittedAt, d.name, c.label, t.name, c.questions[t.id], r.answer, r.owner, r.technology, r.note]);
    }))));
    return toCsv(rows);
  }

  async function loadAll() {
    const [a, g, s] = await withTimeout(Promise.all([db.collection('assessments').get(), db.collection('gov').get(), db.collection('sec').get()]), 15000, 'Loading responses');
    const gBy = {}; g.docs.forEach((d) => { gBy[d.id] = d; });
    const sBy = {}; s.docs.forEach((d) => { sBy[d.id] = d; });
    return a.docs.map((d) => ({ id: d.id, st: stateFrom(d, gBy[d.id], sBy[d.id]) }))
      .sort((x, y) => String(y.st.updatedAt).localeCompare(String(x.st.updatedAt)));
  }

  function exportPanel(all) {
    const out = h('div', { class: 'export-out', hidden: true });
    async function offer(name, text) {
      const dl = await claude.use('downloads').catch(() => null);
      if (dl) {
        try { await dl.save({ filename: name, data: text }); return; } catch (e) { /* declined or unavailable: show the text instead */ }
      }
      out.textContent = '';
      const ta = h('textarea', { rows: 8, readonly: true, 'aria-label': name });
      ta.value = text;
      out.appendChild(h('div', { class: 'fld' }, h('div', { class: 'fl-row' }, h('span', { class: 'fl' }, name),
        h('button', { type: 'button', class: 'btn', onclick: async () => {
          try { await navigator.clipboard.writeText(text); toast('Copied. Paste it into a .csv or .json file.'); } catch (e) { ta.select(); toast('Select all and copy the text.'); }
        } }, 'Copy')), ta));
      out.hidden = false;
    }
    return h('div', null,
      h('div', { class: 'acts' },
        h('button', { type: 'button', class: 'btn', onclick: () => offer('governance-responses.csv', govCsv(all)) }, 'Export governance (CSV)'),
        h('button', { type: 'button', class: 'btn', onclick: () => offer('security-responses.csv', secCsv(all)) }, 'Export security (CSV)'),
        h('button', { type: 'button', class: 'btn', onclick: () => offer('assessments.json', JSON.stringify({ exportedAt: new Date().toISOString(), questionnaire: Q.version, assessments: all.map((x) => Object.assign({ id: x.id }, x.st)) }, null, 2)) }, 'Export all (JSON)')),
      out);
  }

  function adminPage() {
    const body = h('div', null, h('p', { class: 'fine' }, 'Loading responses…'));
    const page = h('section', { class: 'page' },
      h('div', { class: 'page-head' }, h('div', { class: 'eyebrow' }, 'Owner'), h('h1', null, 'All responses'),
        h('p', { class: 'lede' }, 'Only you and the page’s editors see this. Respondents need Contributor access to save answers.')),
      body);
    renderAdminList(body);
    return page;
  }

  async function renderAdminList(body) {
    let all;
    try { all = await loadAll(); } catch (e) { body.textContent = ''; body.appendChild(h('p', { class: 'alert' }, dbMessage(e))); return; }
    let names = {};
    try { names = await user.profiles(all.map((x) => x.id)); } catch (e) { names = {}; }
    body.textContent = '';
    const submitted = all.filter((x) => x.st.status === 'submitted').length;
    const tbody = h('tbody');
    all.forEach(({ id, st }) => {
      const ev = Rules.evaluate(Q, st);
      const acct = (names[id] && names[id].name) || '';
      tbody.appendChild(h('tr', null,
        h('td', null, h('strong', null, st.profile.org || '(no organization yet)')),
        h('td', null, st.profile.name || '—', acct && acct !== st.profile.name ? h('div', { class: 'fine' }, 'Account: ' + acct) : null),
        h('td', null, h('span', { class: 'badge ' + st.status }, st.status === 'submitted' ? 'Submitted' : 'Draft')),
        h('td', { class: 'num' }, ev.governance.complete + '/' + ev.governance.total),
        h('td', { class: 'num' }, ev.security.complete + '/' + ev.security.total),
        h('td', null, fmt(st.updatedAt)),
        h('td', null, fmt(st.submittedAt)),
        h('td', null, h('button', { type: 'button', class: 'btn', onclick: () => renderAdminDetail(body, id, st, acct) }, 'View'))));
    });
    body.appendChild(h('div', { class: 'toolbar' },
      h('p', { class: 'lede' }, all.length + ' questionnaire' + (all.length === 1 ? '' : 's') + ', ' + submitted + ' submitted.'),
      h('button', { type: 'button', class: 'btn ghost', onclick: () => { body.textContent = 'Loading…'; renderAdminList(body); } }, 'Refresh')));
    body.appendChild(h('div', { class: 'panel' }, exportPanel(all)));
    body.appendChild(h('div', { class: 'panel table-wrap' }, all.length
      ? h('table', { class: 'admin-table' }, h('thead', null, h('tr', null, ['Organization', 'Respondent', 'Status', 'Governance', 'Security', 'Last updated', 'Submitted', ''].map((x) => h('th', { scope: 'col' }, x)))), tbody)
      : h('p', null, 'No responses yet. Share this page with respondents as Contributors.')));
  }

  function renderAdminDetail(body, id, st, acct) {
    const ev = Rules.evaluate(Q, st);
    body.textContent = '';
    const msg = h('p', { class: 'status-msg', role: 'status' });
    const confirmDel = h('div', { class: 'confirm', hidden: true },
      h('p', null, 'Delete this questionnaire and all of its answers? This cannot be undone.'),
      h('div', { class: 'acts' },
        h('button', { type: 'button', class: 'btn primary', onclick: async () => {
          try {
            await db.doc('gov/' + id).delete(); await db.doc('sec/' + id).delete(); await db.doc('assessments/' + id).delete();
            toast('Deleted.');
            if (id === uid) {
              S = { status: 'draft', lenient: false, profile: { org: '', name: '', role: '', email: '', scope: '', concern: '', footprint: [] }, governance: {}, security: {}, startedAt: null, updatedAt: null, submittedAt: null };
              $('sidenav').hidden = true; $('topProgress').hidden = true; $('topActions').hidden = true;
              history.replaceState(null, '', location.pathname + location.search);
              welcome(canWriteG);
              return;
            }
            body.textContent = 'Loading…'; renderAdminList(body);
          } catch (e) { msg.textContent = dbMessage(e); }
        } }, 'Yes, delete'),
        h('button', { type: 'button', class: 'btn', onclick: () => { confirmDel.hidden = true; } }, 'Cancel')));
    const reopen = st.status === 'submitted' ? h('button', { type: 'button', class: 'btn', onclick: async () => {
      try {
        await db.doc('assessments/' + id).update({ status: 'draft', submittedAt: null });
        st.status = 'draft'; st.submittedAt = null;
        toast('Reopened. The respondent can edit their answers again.');
        if (id === uid) { S.status = 'draft'; S.submittedAt = null; }
        renderAdminDetail(body, id, st, acct);
      } catch (e) { msg.textContent = dbMessage(e); }
    } }, 'Reopen for edits') : null;
    body.appendChild(h('div', { class: 'toolbar' },
      h('div', null, h('button', { type: 'button', class: 'link-btn', onclick: () => { body.textContent = 'Loading…'; renderAdminList(body); } }, '‹ All responses'),
        h('h2', { class: 'h2', style: null }, st.profile.org || '(no organization yet)'),
        h('p', { class: 'fine' }, (st.status === 'submitted' ? 'Submitted ' + fmt(st.submittedAt) : 'Draft, last updated ' + fmt(st.updatedAt)) + ' · ' + ev.complete + ' of ' + ev.total + ' complete' + (acct ? ' · Account: ' + acct : ''))),
      h('div', { class: 'acts' }, reopen, h('button', { type: 'button', class: 'btn danger', onclick: () => { confirmDel.hidden = false; } }, 'Delete'))));
    body.appendChild(confirmDel);
    body.appendChild(msg);
    body.appendChild(h('div', { class: 'panel' }, h('h2', { class: 'h2' }, 'Respondent'), window.Report.profile(st, Q)));
    body.appendChild(h('div', { class: 'panel' }, h('h2', { class: 'h2' }, 'Readiness snapshot'), window.Report.summary(Q, ev)));
    body.appendChild(h('div', { class: 'panel' }, window.Report.responses(Q, st)));
    window.scrollTo(0, 0);
  }

  // ---------- start ----------
  function showApp() {
    $('shell').classList.remove('no-nav');
    $('sidenav').hidden = false;
    $('topProgress').hidden = false;
    $('topActions').hidden = false;
    buildPages();
    const i = pages.findIndex((p) => '#' + p.id === location.hash);
    pageIdx = i >= 0 ? i : 0;
    setSaveState(S.updatedAt ? 'Saved ' + fmt(S.updatedAt) : '');
    renderPage();
  }

  function welcome(canWrite) {
    $('shell').classList.add('no-nav');
    const msg = h('p', { class: 'status-msg', role: 'status' });
    const btn = h('button', { type: 'button', class: 'btn primary big', disabled: canWrite === false, onclick: async () => {
      btn.disabled = true;
      msg.textContent = 'Starting…';
      S.startedAt = S.updatedAt = new Date().toISOString();
      try {
        await withTimeout(refs().a.set(assessmentDoc()), 15000, 'Saving');
        showApp();
        toast('Started. Your answers save automatically; come back to this page any time to continue.');
      } catch (e) { btn.disabled = false; msg.textContent = dbMessage(e); }
    } }, 'Start the questionnaire');
    const view = $('view');
    view.textContent = '';
    view.appendChild(h('section', { class: 'page welcome' },
      h('div', { class: 'page-head' }, h('div', { class: 'eyebrow' }, 'Readiness assessment'), h('h1', null, Q.title),
        h('p', { class: 'lede' }, 'Tell us where your AI governance and AI security controls stand today. It takes about 45 to 60 minutes, and you can stop and come back at any time.')),
      h('div', { class: 'grid2' },
        h('div', { class: 'panel' }, h('h2', { class: 'h2' }, 'Part 1 · AI Governance'),
          h('p', null, Q.governance.controls.length + ' controls from the NIST AI Risk Management Framework Govern function, in ' + Q.governance.categories.length + ' categories. Answer Yes, Somewhat, or No, and tell us what supports each answer.')),
        h('div', { class: 'panel' }, h('h2', { class: 'h2' }, 'Part 2 · AI Security'),
          h('p', null, Q.security.domains.reduce((n, d) => n + d.capabilities.length, 0) + ' capabilities across ' + Q.security.domains.length + ' domains, each asked at three tiers: your Foundation baseline, AI-specific controls, and Agentic AI.'))),
      h('ul', { class: 'expect' },
        h('li', null, h('b', null, 'Answer for your whole organization. '), 'If practice differs between teams, choose the less mature answer and add a note.'),
        h('li', null, h('b', null, 'Bring in the right people. '), 'Some areas need security, IT, data, AI engineering, or governance input.'),
        h('li', null, h('b', null, 'Your answers save automatically '), 'to this page’s database under your Claude account. The questionnaire’s owner and editors can see them; other respondents cannot.')),
      canWrite === false ? h('p', { class: 'alert' }, 'You can view this page but not save answers. Ask the questionnaire’s owner to give you Contributor access.') : null,
      h('div', { class: 'acts' }, btn, canAdmin ? h('button', { type: 'button', class: 'btn', onclick: () => { buildPages(); showAdminOnly(); } }, 'See all responses') : null),
      msg));
  }

  function showAdminOnly() {
    $('shell').classList.add('no-nav');
    pageIdx = pages.findIndex((p) => p.type === 'admin');
    const view = $('view');
    view.textContent = '';
    view.appendChild(h('button', { type: 'button', class: 'link-btn', onclick: () => welcome(canWriteG) }, '‹ Back'));
    view.appendChild(adminPage());
  }

  async function init() {
    $('btnNav').addEventListener('click', () => {
      const open = document.body.classList.toggle('nav-open');
      $('btnNav').setAttribute('aria-expanded', String(open));
    });
    Q = await withTimeout(fetch('questionnaire.json').then((r) => { if (!r.ok) throw new Error('Questions failed to load'); return r.json(); }), 15000, 'Loading the questions');
    if (!window.claude || typeof window.claude.use !== 'function') {
      showMessage('Open this page on claude.ai', 'This questionnaire saves answers through claude.ai. Open it from its claude.ai link while signed in.');
      return;
    }
    showMessage('Connecting…', 'Getting your saved answers.');
    [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
    if (!db) { showMessage('Sign in to answer', 'Sign in to claude.ai with an account that has access to this page, then open it again.'); return; }
    uid = user ? await user.id() : null;
    if (!uid) { showMessage('Sign in to answer', 'This page could not identify your account, so it cannot save answers. Sign in to claude.ai and open it again.'); return; }
    canAdmin = user ? !!(await user.canEdit()) : false;
    const canWrite = user ? await user.can('data.write') : null;
    canWriteG = canWrite;

    S = { status: 'draft', lenient: false, profile: { org: '', name: '', role: '', email: '', scope: '', concern: '', footprint: [] }, governance: {}, security: {}, startedAt: null, updatedAt: null, submittedAt: null };
    let snaps;
    try {
      const r = refs();
      snaps = await withTimeout(Promise.all([r.a.get(), r.g.get(), r.s.get()]), 12000, 'Loading your answers');
    } catch (e) {
      showMessage('Your answers can’t be reached yet', dbMessage(e) + ' Reload the page to try again; nothing has been changed.');
      return;
    }
    if (!snaps[0].exists) { welcome(canWrite); return; }
    S = stateFrom(snaps[0], snaps[1], snaps[2]);
    showApp();
  }

  init().catch((e) => showMessage('The questionnaire could not load', e.message));
}
