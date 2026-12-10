/* Read-only views shared by the respondent form and the admin dashboard. Exposes window.Report. */
(function () {
  'use strict';

  /** Small DOM builder. Strings become text nodes, so user input is never parsed as HTML. */
  function h(tag, attrs) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const k in attrs) {
        const v = attrs[k];
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (v === true) el.setAttribute(k, '');
        else el.setAttribute(k, v);
      }
    }
    for (let i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, c) {
    if (c === undefined || c === null || c === false) return;
    if (Array.isArray(c)) c.forEach((x) => append(el, x));
    else el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }

  const SEG_ORDER = ['yes', 'somewhat', 'partial', 'no', 'unsure', 'na', 'unanswered', 'notReached'];
  const SEG_LABEL = { yes: 'Yes', somewhat: 'Somewhat', partial: 'Partially', no: 'No', unsure: 'Not sure', na: 'N/A', unanswered: 'Not answered', notReached: 'Not reached' };

  /** Stacked bar from a counts object. */
  function stack(counts, total) {
    const bar = h('div', { class: 'stack', role: 'img' });
    const parts = [];
    SEG_ORDER.forEach((k) => {
      const n = counts[k] || 0;
      if (!n) return;
      const seg = h('span', { class: 'seg s-' + k, title: SEG_LABEL[k] + ': ' + n });
      seg.style.width = (100 * n / total) + '%';
      bar.appendChild(seg);
      parts.push(SEG_LABEL[k] + ' ' + n);
    });
    bar.setAttribute('aria-label', parts.join(', '));
    return bar;
  }

  function legend(keys) {
    return h('div', { class: 'legend', 'aria-hidden': 'true' },
      keys.map((k) => h('span', null, h('i', { class: 's-' + k }), SEG_LABEL[k])));
  }

  function summary(q, ev) {
    const govRows = ev.governance.categories.map((c) => h('tr', null,
      h('th', { scope: 'row' }, 'Govern ' + c.id + ': ' + c.name),
      h('td', { class: 'num' }, c.yes), h('td', { class: 'num' }, c.somewhat), h('td', { class: 'num' }, c.no),
      h('td', { class: 'num' }, c.unanswered), h('td', { class: 'num' }, c.total),
      h('td', { class: 'bar-cell' }, stack(c, c.total))));
    const g = ev.governance.categories.reduce((a, c) => {
      ['yes', 'somewhat', 'no', 'unanswered', 'total'].forEach((k) => { a[k] = (a[k] || 0) + c[k]; });
      return a;
    }, {});

    const tiers = q.security.tiers;
    const secRows = ev.security.domains.map((d) => h('tr', null,
      h('th', { scope: 'row' }, d.name),
      h('td', { class: 'num' }, d.capabilities),
      tiers.map((t) => {
        const c = d.tiers[t.id];
        return h('td', { class: 'bar-cell' }, stack(c, d.capabilities),
          h('span', { class: 'cell-note num' }, c.yes + ' yes · ' + c.partial + ' partial'));
      }),
      h('td', { class: 'num' }, d.avgDepth.toFixed(1))));

    return h('div', { class: 'summary' },
      h('h3', null, 'AI Governance — NIST AI RMF Govern (' + ev.governance.total + ' controls)'),
      legend(['yes', 'somewhat', 'no', 'unanswered']),
      h('div', { class: 'table-wrap' }, h('table', { class: 'sum-table' },
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Category'), h('th', { scope: 'col' }, 'Yes'),
          h('th', { scope: 'col' }, 'Somewhat'), h('th', { scope: 'col' }, 'No'), h('th', { scope: 'col' }, 'Not answered'),
          h('th', { scope: 'col' }, 'Total'), h('th', { scope: 'col' }, h('span', { class: 'sr' }, 'Distribution')))),
        h('tbody', null, govRows),
        h('tfoot', null, h('tr', null, h('th', { scope: 'row' }, 'Total'), h('td', { class: 'num' }, g.yes),
          h('td', { class: 'num' }, g.somewhat), h('td', { class: 'num' }, g.no), h('td', { class: 'num' }, g.unanswered),
          h('td', { class: 'num' }, g.total), h('td', null, stack(g, g.total)))))),
      h('h3', null, 'AI Security — ' + ev.security.domains.length + ' domains · ' + ev.security.total + ' capabilities · 3 tiers'),
      legend(['yes', 'partial', 'no', 'unsure', 'na', 'unanswered', 'notReached']),
      h('div', { class: 'table-wrap' }, h('table', { class: 'sum-table' },
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Domain'), h('th', { scope: 'col' }, 'Capabilities'),
          tiers.map((t) => h('th', { scope: 'col' }, t.name)),
          h('th', { scope: 'col', title: 'Average number of tiers in a row answered Yes (0 to 3)' }, 'Avg. depth'))),
        h('tbody', null, secRows))),
      h('p', { class: 'fine' }, 'Depth counts how many tiers in a row are answered Yes for each capability, from Foundation through AI to Agentic (0 to 3). “Not reached” means an earlier tier was not answered Yes, so the question did not open.'));
  }

  function field(label, value) {
    if (!value) return null;
    return h('div', { class: 'ro-field' }, h('span', { class: 'ro-label' }, label), h('span', { class: 'ro-value' }, value));
  }

  function answerChip(v, answers) {
    const a = answers.find((x) => x.v === v);
    return h('span', { class: 'chip a-' + (v || 'none') }, a ? a.label : 'Not answered');
  }

  function profile(state, q) {
    const p = state.profile || {};
    return h('div', { class: 'ro-grid' },
      field('Organization', p.org), field('Respondent', p.name), field('Role', p.role), field('Email', p.email),
      field('Scope of answers', p.scope), field('Where AI is in use', (p.footprint || []).join(', ')),
      field('Top AI security concern', p.concern),
      field('Security tiers open on', state.lenient ? 'Yes or Partially' : 'Yes only'));
  }

  function responses(q, state) {
    const wrap = h('div', { class: 'responses' });
    wrap.appendChild(h('h3', null, 'AI Governance responses'));
    q.governance.categories.forEach((cat) => {
      const sec = h('section', { class: 'ro-section' }, h('h4', null, 'Govern ' + cat.id + ': ' + cat.name));
      q.governance.controls.filter((c) => c.category === cat.id).forEach((c) => {
        const r = (state.governance || {})[c.id] || {};
        sec.appendChild(h('div', { class: 'ro-item' },
          h('div', { class: 'ro-head' }, h('span', { class: 'ro-id' }, 'Govern ' + c.id), h('strong', null, c.label), answerChip(r.answer, q.governance.answers)),
          h('p', { class: 'ro-q' }, c.statement),
          field(r.answer === 'somewhat' ? 'What is in place / missing' : 'Explanation / evidence', r.explanation),
          field('Tool supports the control', r.toolSupports === 'yes' ? 'Yes' : r.toolSupports === 'no' ? 'No' : ''),
          field('Tool(s)', r.toolNames), field('How the tool supports it', r.toolHow), field('Gap or plan', r.gapPlan)));
      });
      wrap.appendChild(sec);
    });
    wrap.appendChild(h('h3', null, 'AI Security responses'));
    q.security.domains.forEach((d) => {
      const sec = h('section', { class: 'ro-section' }, h('h4', null, d.name));
      d.capabilities.forEach((c) => {
        const ans = (state.security || {})[c.id] || {};
        const a = {};
        q.security.tiers.forEach((t) => { if (ans[t.id] && ans[t.id].answer) a[t.id] = ans[t.id].answer; });
        const av = window.Rules.availableTiers(a, state.lenient);
        sec.appendChild(h('div', { class: 'ro-item' },
          h('div', { class: 'ro-head' }, h('strong', null, c.label)),
          q.security.tiers.map((t) => {
            const r = ans[t.id] || {};
            if (!av[t.id]) {
              return h('div', { class: 'ro-tier muted' }, h('span', { class: 'ro-tier-name' }, t.name), h('span', { class: 'ro-q' }, c.questions[t.id]), h('span', { class: 'chip a-none' }, 'Not reached'));
            }
            return h('div', { class: 'ro-tier' },
              h('span', { class: 'ro-tier-name' }, t.name), h('span', { class: 'ro-q' }, c.questions[t.id]), answerChip(r.answer, q.security.answers),
              h('div', { class: 'ro-tier-meta' }, field('Owner', r.owner), field('Supporting technology', r.technology), field('Note', r.note)));
          })));
      });
      wrap.appendChild(sec);
    });
    return wrap;
  }

  window.Report = { h, append, stack, summary, profile, responses };
})();
