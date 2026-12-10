/* Respondent form. Answers are autosaved to the server; the browser keeps only the resume key. */
(function () {
  'use strict';
  const { h } = window.Report;
  const Rules = window.Rules;
  const LS_KEY = 'ai-readiness-assessment';
  const $ = (id) => document.getElementById(id);

  let Q = null; // questionnaire definition
  let CFG = {};
  let S = null; // current assessment state
  let pages = [];
  let pageIdx = 0;
  const cardSync = []; // sync functions for cards on the current page

  // ---------- server ----------
  async function api(method, url, body) {
    const headers = {};
    if (S && S.token) headers['X-Assessment-Token'] = S.token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed (' + res.status + ')'), { status: res.status });
    return data;
  }

  function payload() {
    return { lenient: S.lenient, profile: S.profile, governance: S.governance, security: S.security };
  }

  // ---------- autosave ----------
  let saveTimer = 0;
  let saving = false;
  let dirty = false;
  function setSaveState(text, warn) {
    const el = $('saveState');
    el.textContent = text;
    el.classList.toggle('warn', !!warn);
  }
  function changed() {
    dirty = true;
    setSaveState('Unsaved changes');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 700);
    refresh();
  }
  async function flush() {
    if (!dirty || S.status === 'submitted') return;
    if (saving) { saveTimer = setTimeout(flush, 400); return; }
    saving = true;
    dirty = false;
    setSaveState('Saving…');
    try {
      const r = await api('PUT', '/api/assessments/' + S.id, payload());
      S.updatedAt = r.updatedAt;
      setSaveState(dirty ? 'Unsaved changes' : 'Saved ' + new Date(r.updatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
    } catch (e) {
      dirty = true;
      setSaveState(e.status === 409 ? 'Locked: already submitted' : 'Not saved. Retrying…', true);
      if (e.status !== 409) saveTimer = setTimeout(flush, 5000);
    } finally {
      saving = false;
    }
  }
  window.addEventListener('beforeunload', (e) => {
    if (dirty) { flush(); e.preventDefault(); e.returnValue = ''; }
  });

  // ---------- helpers ----------
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { t.hidden = true; }, 3200);
  }
  function resumeLink() {
    return location.origin + location.pathname + '#a=' + S.id + '&k=' + encodeURIComponent(S.token);
  }
  let uid = 0;
  const nextId = (p) => p + '-' + (++uid);

  /** Radio group rendered as a row of pill buttons. */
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
  function buildPages() {
    pages = [{ type: 'about', title: 'About you', group: 'Start' }];
    Q.governance.categories.forEach((c) => pages.push({ type: 'gov', cat: c, title: 'Govern ' + c.id + ': ' + c.name, short: c.name, group: 'AI Governance' }));
    Q.security.domains.forEach((d) => pages.push({ type: 'sec', dom: d, title: d.name, short: d.name.replace(/ \(.*\)$/, ''), group: 'AI Security' }));
    pages.push({ type: 'review', title: 'Review & submit', group: 'Finish' });
  }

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

  function refresh() {
    const ev = Rules.evaluate(Q, S);
    $('progBar').style.width = (100 * ev.complete / ev.total) + '%';
    $('progText').textContent = ev.complete + ' of ' + ev.total + ' complete';
    renderNav(ev);
    cardSync.forEach((fn) => fn(ev));
    return ev;
  }

  function go(i, focusId) {
    flush();
    pageIdx = Math.max(0, Math.min(pages.length - 1, i));
    history.replaceState(null, '', location.pathname + location.search + '#p=' + pageIdx);
    closeNav();
    renderPage();
    if (focusId) {
      const el = document.getElementById(focusId);
      if (el) { el.scrollIntoView({ block: 'start' }); const f = el.querySelector('input,textarea'); if (f) f.focus({ preventScroll: true }); return; }
    }
    window.scrollTo(0, 0);
    $('main').focus({ preventScroll: true });
  }

  function pager() {
    const prev = pages[pageIdx - 1];
    const next = pages[pageIdx + 1];
    return h('div', { class: 'pager' },
      prev ? h('button', { type: 'button', class: 'btn', onclick: () => go(pageIdx - 1) }, '‹ ' + (prev.short || prev.title)) : h('span'),
      next ? h('button', { type: 'button', class: 'btn primary', onclick: () => go(pageIdx + 1) }, (next.short || next.title) + ' ›') : null);
  }

  function renderPage() {
    cardSync.length = 0;
    const view = $('view');
    view.textContent = '';
    const p = pages[pageIdx];
    if (p.type === 'about') view.appendChild(aboutPage());
    else if (p.type === 'gov') view.appendChild(govPage(p));
    else if (p.type === 'sec') view.appendChild(secPage(p));
    else view.appendChild(reviewPage());
    view.appendChild(pager());
    refresh();
  }

  // ---------- About ----------
  function aboutPage() {
    const p = S.profile;
    const set = (k) => (v) => { p[k] = v; changed(); };
    const chips = h('div', { class: 'chips', role: 'group', 'aria-labelledby': 'fp-lab' });
    Q.footprintOptions.forEach((opt) => {
      const id = nextId('fp');
      const cb = h('input', { type: 'checkbox', id, class: 'sr-input' });
      cb.checked = p.footprint.includes(opt);
      cb.addEventListener('change', () => {
        p.footprint = cb.checked ? p.footprint.concat(opt) : p.footprint.filter((x) => x !== opt);
        changed();
      });
      chips.appendChild(h('span', { class: 'chip-opt' }, cb, h('label', { for: id }, opt)));
    });
    const gate = radios('gate', [
      { v: 'strict', label: 'Yes only' }, { v: 'lenient', label: 'Yes or Partially' }
    ], S.lenient ? 'lenient' : 'strict', (v) => { S.lenient = v === 'lenient'; changed(); }, 'gate-lab');

    return h('section', { class: 'page' },
      h('div', { class: 'page-head' }, h('div', { class: 'eyebrow' }, 'Start'), h('h1', null, 'About you and how to answer'),
        h('p', { class: 'lede' }, 'This questionnaire has two parts: ' + Q.governance.controls.length + ' AI governance controls based on the NIST AI RMF Govern function, and ' +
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
          textField('What is your top AI security concern right now?', p.concern, set('concern'), { multiline: true, rows: 2, tag: 'Optional', wide: true }))),
      h('div', { class: 'grid2 how-grid' },
        h('div', { class: 'panel' }, h('h2', { class: 'h2' }, 'How to answer'),
          h('h3', { class: 'h3' }, 'AI Governance'),
          h('ul', { class: 'how' }, Q.governance.answers.map((a) => h('li', null, h('b', null, a.label), h('span', null, a.help)))),
          h('p', { class: 'fine' }, 'For Yes or Somewhat, explain what is in place and say whether a tool supports the control. For No, describe the gap or any plans.'),
          h('h3', { class: 'h3' }, 'AI Security'),
          h('ul', { class: 'how' }, Q.security.answers.map((a) => h('li', null, h('b', null, a.label), h('span', null, a.help)))),
          h('p', { class: 'fine' }, 'Each capability has a Foundation, AI, and Agentic question. Answer for your whole organization; if practice differs between teams, choose the less mature answer and add a note.')),
        h('div', { class: 'panel' }, h('h2', { class: 'h2' }, 'Settings and sharing'),
          h('span', { class: 'fl', id: 'gate-lab' }, 'In AI Security, the next tier opens when the previous one is answered'),
          gate,
          h('p', { class: 'fine' }, 'Tiers build on each other: the AI question opens after the Foundation question, and the Agentic question after the AI question.'),
          h('h3', { class: 'h3' }, 'Pause and resume'),
          h('p', { class: 'fine' }, 'Your answers are stored on the server. Use “Copy resume link” at the top to return later or hand the questionnaire to a colleague. Anyone with the link can view and edit these answers until they are submitted.'),
          CFG.contactEmail ? h('p', { class: 'fine' }, 'Questions? Contact ', h('a', { href: 'mailto:' + CFG.contactEmail }, CFG.contactEmail), '.') : null)));
  }

  // ---------- Governance ----------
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

    const why = textField('Why do you feel this control is met?', r.explanation, (v) => { r.explanation = v; changed(); },
      { multiline: true, tag: 'Required', hint: c.evidence[0] ? 'Consider: ' + c.evidence[0] : null, wide: true });
    const toolLab = nextId('tl');
    const toolGroup = radios(domId + '-tool', [{ v: 'yes', label: 'Yes' }, { v: 'no', label: 'No' }], r.toolSupports,
      (v) => { r.toolSupports = v; changed(); }, toolLab);
    const toolNames = textField('Tool(s)', r.toolNames, (v) => { r.toolNames = v; changed(); }, { placeholder: 'Name the tool or platform', max: 300, tag: 'Required' });
    const toolHow = textField('How does it support this control?', r.toolHow, (v) => { r.toolHow = v; changed(); }, { placeholder: 'For example, tracks approvals or stores evidence', max: 1000 });
    const toolFields = h('div', { class: 'grid2' }, toolNames, toolHow);
    const live = h('div', { class: 'reveal' }, why,
      h('div', { class: 'fld' }, h('div', { class: 'fl-row' }, h('span', { class: 'fl', id: toolLab }, 'Is a tool helping you meet this control?'), h('em', { class: 'tag req' }, 'Required')), toolGroup),
      toolFields);
    const gap = textField('What is the gap, or is anything planned?', r.gapPlan, (v) => { r.gapPlan = v; changed(); }, { multiline: true, rows: 2, tag: 'Optional', wide: true });
    const no = h('div', { class: 'reveal' }, gap);

    const ansGroup = radios(domId, Q.governance.answers, r.answer, (v) => { r.answer = v; sync(); changed(); }, qid);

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
        changed();
      }, qid);
      const owner = textField('Owner', r.owner, (v) => { (ans[t.id] = ans[t.id] || {}).owner = v; changed(); }, { max: 200 });
      const tech = textField('Supporting technology', r.technology, (v) => { (ans[t.id] = ans[t.id] || {}).technology = v; changed(); }, { max: 300 });
      const meta = h('div', { class: 'grid2 meta' }, owner, tech);
      const note = textField('Note', r.note, (v) => { (ans[t.id] = ans[t.id] || {}).note = v; changed(); }, { multiline: true, rows: 2, max: 2000, placeholder: 'Add context to your answer (optional)', wide: true });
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
        clearTimeout(saveTimer);
        dirty = true;
        await flush();
        const res = await api('POST', '/api/assessments/' + S.id + '/submit');
        Object.assign(S, res);
        renderSubmitted();
      } catch (e) {
        msg.textContent = e.message;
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

  function renderSubmitted() {
    dirty = false;
    $('sidenav').hidden = true;
    $('btnNav').hidden = true;
    $('btnLink').hidden = false;
    $('shell').classList.add('no-nav');
    setSaveState('Submitted');
    const ev = refreshTop();
    const view = $('view');
    view.textContent = '';
    view.appendChild(h('section', { class: 'page' },
      h('div', { class: 'page-head' }, h('div', { class: 'eyebrow' }, 'Submitted'), h('h1', null, 'Thank you'),
        h('p', { class: 'lede' }, 'Your questionnaire was submitted' + (S.submittedAt ? ' on ' + new Date(S.submittedAt).toLocaleString() : '') + '. Your answers are locked; contact the assessment team if something needs to change.'),
        h('div', { class: 'acts' },
          h('button', { type: 'button', class: 'btn', onclick: () => window.print() }, 'Print or save as PDF'),
          h('button', { type: 'button', class: 'btn ghost', onclick: startOver }, 'Start a new questionnaire'))),
      h('div', { class: 'panel' }, h('h2', { class: 'h2' }, 'Respondent'), window.Report.profile(S, Q)),
      h('div', { class: 'panel' }, h('h2', { class: 'h2' }, 'Readiness snapshot'), window.Report.summary(Q, ev)),
      h('div', { class: 'panel' }, window.Report.responses(Q, S))));
    window.scrollTo(0, 0);
  }

  function refreshTop() {
    const ev = Rules.evaluate(Q, S);
    $('progBar').style.width = (100 * ev.complete / ev.total) + '%';
    $('progText').textContent = ev.complete + ' of ' + ev.total + ' complete';
    return ev;
  }

  // ---------- start / resume ----------
  function startOver() {
    if (dirty) flush();
    localStorage.removeItem(LS_KEY);
    location.href = location.pathname;
  }

  function welcome(errorText) {
    const view = $('view');
    $('shell').classList.add('no-nav');
    const btn = h('button', { type: 'button', class: 'btn primary big', onclick: async () => {
      btn.disabled = true;
      try {
        const r = await api('POST', '/api/assessments');
        localStorage.setItem(LS_KEY, JSON.stringify(r));
        await resume(r.id, r.token, true);
      } catch (e) {
        btn.disabled = false;
        toast(e.message);
      }
    } }, 'Start the questionnaire');
    view.textContent = '';
    view.appendChild(h('section', { class: 'page welcome' },
      h('div', { class: 'page-head' }, h('div', { class: 'eyebrow' }, CFG.brandName || 'Readiness assessment'),
        h('h1', null, Q.title),
        h('p', { class: 'lede' }, 'Tell us where your AI governance and AI security controls stand today. It takes about 45 to 60 minutes, and you can pause and come back at any time.')),
      errorText ? h('p', { class: 'alert' }, errorText) : null,
      h('div', { class: 'grid2' },
        h('div', { class: 'panel' }, h('h2', { class: 'h2' }, 'Part 1 · AI Governance'),
          h('p', null, Q.governance.controls.length + ' controls from the NIST AI Risk Management Framework Govern function, in ' + Q.governance.categories.length + ' categories. Answer Yes, Somewhat, or No, and tell us what supports each answer.')),
        h('div', { class: 'panel' }, h('h2', { class: 'h2' }, 'Part 2 · AI Security'),
          h('p', null, Q.security.domains.reduce((n, d) => n + d.capabilities.length, 0) + ' capabilities across ' + Q.security.domains.length + ' domains. Each is asked at three tiers: your Foundation baseline, AI-specific controls, and Agentic AI.'))),
      h('ul', { class: 'expect' },
        h('li', null, h('b', null, 'Answer for your whole organization. '), 'If practice differs between teams, choose the less mature answer and add a note.'),
        h('li', null, h('b', null, 'Bring in the right people. '), 'Some areas need security, IT, data, AI engineering, or governance input. Share your resume link with colleagues.'),
        h('li', null, h('b', null, 'Your answers save automatically. '), 'They are stored securely on the server, not in a spreadsheet.')),
      h('div', { class: 'acts' }, btn)));
  }

  async function resume(id, token, isNew) {
    S = { id, token };
    let data;
    try {
      data = await api('GET', '/api/assessments/' + id);
    } catch (e) {
      localStorage.removeItem(LS_KEY);
      S = null;
      welcome(e.status === 404 ? 'That resume link is not valid or the questionnaire was removed. You can start a new one.' : e.message);
      return;
    }
    S = Object.assign({ token }, data);
    S.profile.footprint = S.profile.footprint || [];
    $('topProgress').hidden = false;
    $('topActions').hidden = false;
    if (S.status === 'submitted') { renderSubmitted(); return; }
    $('shell').classList.remove('no-nav');
    $('sidenav').hidden = false;
    $('btnNav').hidden = false;
    setSaveState(isNew ? 'Saved' : 'Saved ' + new Date(S.updatedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }));
    buildPages();
    const m = location.hash.match(/p=(\d+)/);
    pageIdx = m ? Math.min(pages.length - 1, Number(m[1])) : 0;
    renderPage();
    if (isNew) toast('Questionnaire started. Use “Copy resume link” to come back later.');
  }

  function closeNav() {
    document.body.classList.remove('nav-open');
    $('btnNav').setAttribute('aria-expanded', 'false');
  }

  async function init() {
    [Q, CFG] = await Promise.all([api('GET', '/api/questionnaire'), api('GET', '/api/config')]);
    if (CFG.brandName) $('brandName').textContent = CFG.brandName;
    $('btnLink').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(resumeLink());
        toast('Resume link copied. Keep it private: anyone with it can edit these answers.');
      } catch (e) {
        window.prompt('Copy this resume link:', resumeLink());
      }
    });
    $('btnNav').addEventListener('click', () => {
      const open = document.body.classList.toggle('nav-open');
      $('btnNav').setAttribute('aria-expanded', String(open));
    });

    // A resume link carries the key in the URL fragment, which is never sent to the server.
    const frag = new URLSearchParams(location.hash.slice(1));
    if (frag.get('a') && frag.get('k')) {
      const saved = { id: frag.get('a'), token: frag.get('k') };
      localStorage.setItem(LS_KEY, JSON.stringify(saved));
      history.replaceState(null, '', location.pathname + location.search);
      return resume(saved.id, saved.token);
    }
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch (e) { saved = null; }
    if (saved && saved.id && saved.token) return resume(saved.id, saved.token);
    welcome();
  }

  document.addEventListener('DOMContentLoaded', () => {
    init().catch((e) => {
      $('view').textContent = '';
      $('view').appendChild(h('p', { class: 'alert' }, 'The questionnaire could not load: ' + e.message));
    });
  });
})();
