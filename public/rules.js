/*
 * Completion and scoring rules, shared by the browser form and the server.
 * Loaded as a plain <script> in the browser (window.Rules) and with require() in Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Rules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TIER_KEYS = ['F', 'A', 'G'];

  /** An answer "opens" the next tier. Strict mode: Yes only. Lenient: Yes or Partially. */
  function opens(v, lenient) {
    return v === 'yes' || (!!lenient && v === 'partial');
  }

  /** Which security tiers are reachable for a capability given its answers. */
  function availableTiers(ans, lenient) {
    const a = ans || {};
    const A = opens(a.F, lenient);
    const G = A && opens(a.A, lenient);
    return { F: true, A: A, G: G };
  }

  function text(v) {
    return typeof v === 'string' ? v.trim() : '';
  }

  /** Returns a list of what is still missing for one governance control (empty = complete). */
  function governanceMissing(r, minExplanation) {
    const out = [];
    if (!r || !r.answer) return ['an answer'];
    if (r.answer === 'yes' || r.answer === 'somewhat') {
      const n = text(r.explanation).length;
      if (n < minExplanation) out.push(n ? 'a longer explanation (at least ' + minExplanation + ' characters)' : 'an explanation');
      if (!r.toolSupports) out.push('whether a tool supports the control');
      else if (r.toolSupports === 'yes' && !text(r.toolNames)) out.push('the name of the tool');
    }
    return out;
  }

  /** Returns a list of what is still missing for one security capability (empty = complete). */
  function securityMissing(ans, lenient) {
    const a = ans || {};
    const av = availableTiers(a, lenient);
    const out = [];
    TIER_KEYS.forEach(function (k) {
      if (av[k] && !a[k]) out.push(k);
    });
    return out;
  }

  /**
   * Computes progress and summary counts.
   * state = { lenient, governance: { [controlId]: {...} }, security: { [capId]: { F:{answer}, ... } } }
   */
  function evaluate(q, state) {
    const st = state || {};
    const gov = st.governance || {};
    const sec = st.security || {};
    const lenient = !!st.lenient;
    const minExp = q.governance.minExplanation;

    const govCats = q.governance.categories.map(function (c) {
      return { id: c.id, name: c.name, yes: 0, somewhat: 0, no: 0, unanswered: 0, total: 0 };
    });
    const catById = {};
    govCats.forEach(function (c) { catById[c.id] = c; });

    const govItems = {};
    let govComplete = 0;
    q.governance.controls.forEach(function (c) {
      const r = gov[c.id] || {};
      const missing = governanceMissing(r, minExp);
      govItems[c.id] = { complete: missing.length === 0, answered: !!r.answer, missing: missing };
      if (!missing.length) govComplete++;
      const cat = catById[c.category];
      cat.total++;
      if (r.answer === 'yes' || r.answer === 'somewhat' || r.answer === 'no') cat[r.answer]++;
      else cat.unanswered++;
    });

    const secDomains = [];
    const secItems = {};
    let secComplete = 0;
    let secTotal = 0;
    q.security.domains.forEach(function (d) {
      const row = { id: d.id, name: d.name, capabilities: d.capabilities.length, complete: 0, depth: 0, tiers: {} };
      TIER_KEYS.forEach(function (k) {
        row.tiers[k] = { yes: 0, partial: 0, no: 0, unsure: 0, na: 0, unanswered: 0, notReached: 0 };
      });
      d.capabilities.forEach(function (c) {
        secTotal++;
        const raw = sec[c.id] || {};
        const a = {};
        TIER_KEYS.forEach(function (k) { if (raw[k] && raw[k].answer) a[k] = raw[k].answer; });
        const av = availableTiers(a, lenient);
        const missing = securityMissing(a, lenient);
        // Depth: how many tiers in a row are fully in place (0-3).
        let depth = 0;
        for (let i = 0; i < TIER_KEYS.length && a[TIER_KEYS[i]] === 'yes'; i++) depth++;
        secItems[c.id] = { complete: missing.length === 0, answered: !!a.F, missing: missing, available: av, depth: depth };
        if (!missing.length) { secComplete++; row.complete++; }
        row.depth += depth;
        TIER_KEYS.forEach(function (k) {
          const t = row.tiers[k];
          if (!av[k]) t.notReached++;
          else if (a[k] && t[a[k]] !== undefined) t[a[k]]++;
          else t.unanswered++;
        });
      });
      row.avgDepth = d.capabilities.length ? row.depth / d.capabilities.length : 0;
      secDomains.push(row);
    });

    const govTotal = q.governance.controls.length;
    return {
      governance: { complete: govComplete, total: govTotal, categories: govCats, items: govItems },
      security: { complete: secComplete, total: secTotal, domains: secDomains, items: secItems },
      complete: govComplete + secComplete,
      total: govTotal + secTotal,
      done: govComplete === govTotal && secComplete === secTotal
    };
  }

  return {
    TIER_KEYS: TIER_KEYS,
    opens: opens,
    availableTiers: availableTiers,
    governanceMissing: governanceMissing,
    securityMissing: securityMissing,
    evaluate: evaluate
  };
});
