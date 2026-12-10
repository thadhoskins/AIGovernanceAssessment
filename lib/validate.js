'use strict';
/*
 * Normalizes a state object sent by the browser. Unknown question ids are dropped,
 * enum values are checked, and free text is trimmed to a maximum length.
 */

const LIMITS = { short: 200, medium: 1000, long: 3000 };

class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

function str(v, max) {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw new ValidationError('Expected text');
  return v.slice(0, max);
}

function oneOf(v, allowed, what) {
  if (v === undefined || v === null || v === '') return '';
  if (!allowed.includes(v)) throw new ValidationError('Invalid ' + what + ': ' + String(v).slice(0, 40));
  return v;
}

function obj(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

function makeValidator(q) {
  const govIds = new Set(q.governance.controls.map((c) => c.id));
  const govAnswers = q.governance.answers.map((a) => a.v);
  const capIds = new Set();
  q.security.domains.forEach((d) => d.capabilities.forEach((c) => capIds.add(c.id)));
  const secAnswers = q.security.answers.map((a) => a.v);
  const tiers = q.security.tiers.map((t) => t.id);
  const footprint = new Set(q.footprintOptions);

  return function normalize(input) {
    const s = obj(input);
    const p = obj(s.profile);
    const out = {
      lenient: !!s.lenient,
      profile: {
        org: str(p.org, LIMITS.short),
        name: str(p.name, LIMITS.short),
        role: str(p.role, LIMITS.short),
        email: str(p.email, LIMITS.short),
        scope: str(p.scope, LIMITS.medium),
        concern: str(p.concern, LIMITS.long),
        footprint: Array.isArray(p.footprint) ? [...new Set(p.footprint.filter((f) => footprint.has(f)))] : []
      },
      governance: {},
      security: {}
    };

    for (const [id, raw] of Object.entries(obj(s.governance))) {
      if (!govIds.has(id)) continue;
      const r = obj(raw);
      const row = {
        answer: oneOf(r.answer, govAnswers, 'governance answer'),
        explanation: str(r.explanation, LIMITS.long),
        toolSupports: oneOf(r.toolSupports, ['yes', 'no'], 'tool answer'),
        toolNames: str(r.toolNames, LIMITS.short + 100),
        toolHow: str(r.toolHow, LIMITS.medium),
        gapPlan: str(r.gapPlan, LIMITS.long)
      };
      if (row.answer || row.explanation || row.toolSupports || row.toolNames || row.toolHow || row.gapPlan) {
        out.governance[id] = row;
      }
    }

    for (const [id, raw] of Object.entries(obj(s.security))) {
      if (!capIds.has(id)) continue;
      const cap = {};
      for (const k of tiers) {
        const r = obj(obj(raw)[k]);
        const row = {
          answer: oneOf(r.answer, secAnswers, 'security answer'),
          owner: str(r.owner, LIMITS.short),
          technology: str(r.technology, LIMITS.short + 100),
          note: str(r.note, LIMITS.long - 1000)
        };
        if (row.answer || row.owner || row.technology || row.note) cap[k] = row;
      }
      if (Object.keys(cap).length) out.security[id] = cap;
    }
    return out;
  };
}

module.exports = { makeValidator, ValidationError };
