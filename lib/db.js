'use strict';
/*
 * SQLite storage for questionnaire responses (Node's built-in node:sqlite, no extra packages).
 *
 * Tables
 *   assessments          one row per respondent / submission, with profile fields
 *   governance_responses one row per assessment x governance control
 *   security_responses   one row per assessment x security capability x tier (F, A, G)
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS assessments (
  id                    TEXT PRIMARY KEY,
  token_hash            TEXT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted')),
  questionnaire_version TEXT NOT NULL,
  gate_lenient          INTEGER NOT NULL DEFAULT 0,
  org_name              TEXT NOT NULL DEFAULT '',
  respondent_name       TEXT NOT NULL DEFAULT '',
  respondent_role       TEXT NOT NULL DEFAULT '',
  respondent_email      TEXT NOT NULL DEFAULT '',
  scope                 TEXT NOT NULL DEFAULT '',
  top_concern           TEXT NOT NULL DEFAULT '',
  ai_footprint          TEXT NOT NULL DEFAULT '[]',
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  submitted_at          TEXT
);

CREATE TABLE IF NOT EXISTS governance_responses (
  assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  control_id    TEXT NOT NULL,
  answer        TEXT CHECK (answer IN ('yes', 'somewhat', 'no')),
  explanation   TEXT NOT NULL DEFAULT '',
  tool_supports TEXT CHECK (tool_supports IN ('yes', 'no')),
  tool_names    TEXT NOT NULL DEFAULT '',
  tool_how      TEXT NOT NULL DEFAULT '',
  gap_plan      TEXT NOT NULL DEFAULT '',
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (assessment_id, control_id)
);

CREATE TABLE IF NOT EXISTS security_responses (
  assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  capability_id TEXT NOT NULL,
  tier          TEXT NOT NULL CHECK (tier IN ('F', 'A', 'G')),
  answer        TEXT CHECK (answer IN ('yes', 'partial', 'no', 'unsure', 'na')),
  owner         TEXT NOT NULL DEFAULT '',
  technology    TEXT NOT NULL DEFAULT '',
  note          TEXT NOT NULL DEFAULT '',
  updated_at    TEXT NOT NULL,
  PRIMARY KEY (assessment_id, capability_id, tier)
);

CREATE INDEX IF NOT EXISTS idx_assessments_updated ON assessments(updated_at);
`;

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function sameHash(a, b) {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function now() {
  return new Date().toISOString();
}

function open(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);

  const st = {
    insert: db.prepare(`INSERT INTO assessments (id, token_hash, questionnaire_version, created_at, updated_at)
                        VALUES (?, ?, ?, ?, ?)`),
    get: db.prepare('SELECT * FROM assessments WHERE id = ?'),
    list: db.prepare('SELECT * FROM assessments ORDER BY updated_at DESC'),
    updateProfile: db.prepare(`UPDATE assessments SET gate_lenient = ?, org_name = ?, respondent_name = ?,
                                 respondent_role = ?, respondent_email = ?, scope = ?, top_concern = ?,
                                 ai_footprint = ?, updated_at = ? WHERE id = ?`),
    setStatus: db.prepare('UPDATE assessments SET status = ?, submitted_at = ?, updated_at = ? WHERE id = ?'),
    del: db.prepare('DELETE FROM assessments WHERE id = ?'),
    govAll: db.prepare('SELECT * FROM governance_responses WHERE assessment_id = ?'),
    govClear: db.prepare('DELETE FROM governance_responses WHERE assessment_id = ?'),
    govPut: db.prepare(`INSERT INTO governance_responses
                          (assessment_id, control_id, answer, explanation, tool_supports, tool_names, tool_how, gap_plan, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    secAll: db.prepare('SELECT * FROM security_responses WHERE assessment_id = ?'),
    secClear: db.prepare('DELETE FROM security_responses WHERE assessment_id = ?'),
    secPut: db.prepare(`INSERT INTO security_responses
                          (assessment_id, capability_id, tier, answer, owner, technology, note, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
    secDelTier: db.prepare('DELETE FROM security_responses WHERE assessment_id = ? AND capability_id = ? AND tier = ?'),
    govExport: db.prepare(`SELECT a.id, a.status, a.org_name, a.respondent_name, a.submitted_at, g.*
                           FROM governance_responses g JOIN assessments a ON a.id = g.assessment_id
                           ORDER BY a.updated_at DESC, g.control_id`),
    secExport: db.prepare(`SELECT a.id, a.status, a.org_name, a.respondent_name, a.submitted_at, s.*
                           FROM security_responses s JOIN assessments a ON a.id = s.assessment_id
                           ORDER BY a.updated_at DESC, s.capability_id, s.tier`)
  };

  function tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  function create(version) {
    const id = crypto.randomUUID();
    const token = crypto.randomBytes(24).toString('base64url');
    const t = now();
    st.insert.run(id, hashToken(token), version, t, t);
    return { id, token };
  }

  function getRow(id) {
    return st.get.get(id) || null;
  }

  function checkToken(row, token) {
    return !!row && typeof token === 'string' && token.length > 0 && sameHash(row.token_hash, hashToken(token));
  }

  /** Full state in the shape the browser form uses. */
  function load(id) {
    const a = getRow(id);
    if (!a) return null;
    let footprint = [];
    try { footprint = JSON.parse(a.ai_footprint); } catch (e) { footprint = []; }
    const governance = {};
    for (const r of st.govAll.all(id)) {
      governance[r.control_id] = {
        answer: r.answer || '', explanation: r.explanation, toolSupports: r.tool_supports || '',
        toolNames: r.tool_names, toolHow: r.tool_how, gapPlan: r.gap_plan
      };
    }
    const security = {};
    for (const r of st.secAll.all(id)) {
      (security[r.capability_id] = security[r.capability_id] || {})[r.tier] = {
        answer: r.answer || '', owner: r.owner, technology: r.technology, note: r.note
      };
    }
    return {
      id: a.id,
      status: a.status,
      version: a.questionnaire_version,
      createdAt: a.created_at,
      updatedAt: a.updated_at,
      submittedAt: a.submitted_at,
      lenient: !!a.gate_lenient,
      profile: {
        org: a.org_name, name: a.respondent_name, role: a.respondent_role, email: a.respondent_email,
        scope: a.scope, concern: a.top_concern, footprint
      },
      governance,
      security
    };
  }

  /** Replaces all answers for an assessment with a validated, normalized state. */
  function save(id, s) {
    const t = now();
    tx(() => {
      const p = s.profile;
      st.updateProfile.run(s.lenient ? 1 : 0, p.org, p.name, p.role, p.email, p.scope, p.concern,
        JSON.stringify(p.footprint), t, id);
      st.govClear.run(id);
      for (const [cid, r] of Object.entries(s.governance)) {
        st.govPut.run(id, cid, r.answer || null, r.explanation, r.toolSupports || null, r.toolNames, r.toolHow, r.gapPlan, t);
      }
      st.secClear.run(id);
      for (const [cid, tiers] of Object.entries(s.security)) {
        for (const [k, r] of Object.entries(tiers)) {
          st.secPut.run(id, cid, k, r.answer || null, r.owner, r.technology, r.note, t);
        }
      }
    });
  }

  /** Marks submitted and drops answers to tiers the gating left unreachable. */
  function submit(id, unreachable) {
    const t = now();
    tx(() => {
      for (const [cid, k] of unreachable) st.secDelTier.run(id, cid, k);
      st.setStatus.run('submitted', t, t, id);
    });
  }

  function reopen(id) {
    st.setStatus.run('draft', null, now(), id);
  }

  return {
    db,
    create,
    getRow,
    checkToken,
    load,
    save,
    submit,
    reopen,
    remove: (id) => st.del.run(id).changes > 0,
    listRows: () => st.list.all(),
    exportGovernance: () => st.govExport.all(),
    exportSecurity: () => st.secExport.all(),
    close: () => db.close()
  };
}

module.exports = { open, hashToken };
