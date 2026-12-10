# AI Governance & Security Readiness Questionnaire

A web form for answering the AI Governance & Security Readiness Questionnaire. Responses are stored in a
SQLite database, not a spreadsheet.

- **Part 1, AI Governance:** 19 controls from the NIST AI RMF Govern function, in 6 categories.
  Answer Yes / Somewhat / No. Yes or Somewhat asks for an explanation (at least 15 characters) and whether a
  tool supports the control (and which tool). No asks for the gap or plan (optional).
- **Part 2, AI Security:** 58 capabilities in 8 domains, each asked at three tiers: Foundation, AI, and
  Agentic. Answers are Yes / Partially / No / Not sure / N/A, with an optional owner, supporting technology,
  and note. The next tier opens when the previous one is answered Yes (or, as a respondent setting, Yes or Partially).
- **Review & submit:** a readiness snapshot (the same counts as the workbook's Summary tab), a list of
  what is still missing with links, and a submit step that locks the answers.

The question text comes from the two source files (the Excel workbook and the HTML questionnaire, whose
questions are identical) and lives in [`data/questionnaire.json`](data/questionnaire.json).

## Run it

Needs Node.js 22.13 or later. There are no npm dependencies: the server uses `node:http` and the built-in `node:sqlite`.

```bash
ADMIN_PASSWORD='choose-a-strong-password' npm start
```

Then open <http://localhost:8417> for the questionnaire and <http://localhost:8417/admin> for the responses.

The terminal prints the exact address. If port 8417 is taken by another program, the server stops with a message; pick another port with `PORT=9000 npm start`.

| Variable         | Default                 | Purpose |
|------------------|-------------------------|---------|
| `PORT`           | `8417`                  | Port to listen on |
| `HOST`           | `127.0.0.1`             | Address to listen on. `0.0.0.0` accepts connections from other machines |
| `DB_FILE`        | `./data/responses.db`   | SQLite database file |
| `ADMIN_PASSWORD` | *(unset: admin is off)* | Password for the `/admin` dashboard and admin API |
| `BRAND_NAME`     | *(empty)*               | Organization name shown in the header |
| `CONTACT_EMAIL`  | *(empty)*               | Contact address shown to respondents |

With Docker:

```bash
docker build -t ai-readiness .
```

```bash
docker run -p 8417:8417 -e ADMIN_PASSWORD='choose-a-strong-password' -v ai-readiness-data:/var/lib/questionnaire ai-readiness
```

Put it behind HTTPS (a reverse proxy or your platform's TLS) before sharing it outside your network.

## How respondents use it

1. Open the site and choose **Start the questionnaire**. A draft is created on the server.
2. Answers save automatically. **Copy resume link** gives a private link to continue later, on another
   device, or to hand the questionnaire to a colleague. The key is in the URL fragment (`#…`), so it is not
   sent in server logs. Anyone with the link can edit until it is submitted.
3. **Review & submit** shows what is missing. Submitting locks the answers and shows a printable summary.

## Admin dashboard (`/admin`)

- List of all questionnaires with status and progress.
- Read-only view of each one, with the readiness snapshot and every answer; print it to PDF.
- **Reopen** a submitted questionnaire so the respondent can edit again; **Delete** one.
- Exports: governance responses (CSV), security responses (CSV, one row per capability and tier), or
  everything (JSON). CSV cells are protected against formula injection.

## Data model

| Table | One row per | Columns |
|-------|-------------|---------|
| `assessments` | questionnaire | status, organization, respondent, role, email, scope, top concern, AI footprint, gating mode, timestamps, hashed resume key |
| `governance_responses` | questionnaire × control | answer, explanation, tool supports, tool names, how the tool supports it, gap or plan |
| `security_responses` | questionnaire × capability × tier | answer, owner, supporting technology, note |

The database can be queried directly, for example:

```bash
sqlite3 data/responses.db "SELECT control_id, answer, COUNT(*) FROM governance_responses GROUP BY 1, 2"
```

## API

| Method & path | Auth | Purpose |
|---------------|------|---------|
| `GET /api/questionnaire` | none | Question definitions |
| `POST /api/assessments` | none | Create a draft; returns `{ id, token }` |
| `GET /api/assessments/:id` | `X-Assessment-Token` | Load answers, progress, and summary |
| `PUT /api/assessments/:id` | `X-Assessment-Token` | Save answers (validated against the question set) |
| `POST /api/assessments/:id/submit` | `X-Assessment-Token` | Submit and lock (requires every item complete) |
| `GET /api/admin/assessments[/:id]` | Basic auth (`ADMIN_PASSWORD`) | List or view |
| `POST /api/admin/assessments/:id/reopen`, `DELETE /api/admin/assessments/:id` | Basic auth | Reopen or delete |
| `GET /api/admin/export/governance.csv`, `/security.csv`, `/export.json` | Basic auth | Exports |

## Tests

```bash
npm test
```

## Project layout

```
server.js                 HTTP server and API routes
lib/db.js                 SQLite schema and queries
lib/validate.js           Input validation against the question set
data/questionnaire.json   All questions, guidance, and answer options
public/index.html, app.js Respondent form
public/admin.html, admin.js Admin dashboard
public/rules.js           Completion, gating, and scoring rules (shared by browser and server)
public/report.js          Read-only summary and answer views
test/api.test.js          API tests
```

Responses are self-reported and preliminary. They support planning conversations and do not replace a
formal security assessment.
