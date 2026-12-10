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

## Hosted version (claude.ai)

`hosted/` holds a version that runs as a claude.ai artifact page, with no server to run. Answers are saved
to the page's built-in database, one record per person's Claude account:

| Collection | One document per person | Who can read / write |
|------------|-------------------------|----------------------|
| `assessments/<user>` | status, profile, progress | the person themselves, plus the page's owner and editors |
| `gov/<user>` | governance answers | same |
| `sec/<user>` | security answers | same |

The owner and editors get an **All responses** page with a readiness summary per respondent, reopen and
delete, and CSV/JSON exports. Respondents need **Contributor** access to the page to save answers; Viewers
can only read. Each Claude account fills in one questionnaire.

The published page is built from `hosted/index.html`, `hosted/app.js`, and the shared `public/styles.css`,
`public/rules.js`, `public/report.js`, and `data/questionnaire.json`.

## Run it on your computer

1. **Install Node.js 22.13 or later** from <https://nodejs.org> (choose the LTS version). To check, run
   `node --version` in a terminal; it must say v22.13 or higher.
2. **Get the code.** Clone the repository and check out the `claude/cool-bardeen-za3r59` branch, or download
   it as a ZIP from GitHub and unzip it.
3. **Open a terminal in the project folder**, the one that contains `server.js`.
   On Windows, open the folder in File Explorer, type `cmd` in the address bar, and press Enter.
4. **Start it:**

   ```bash
   npm start -- --admin-password choose-a-strong-password
   ```

   This works the same in Command Prompt, PowerShell, and macOS/Linux terminals. There is nothing to install
   with npm.
5. Your browser opens the questionnaire. The terminal shows the address, for example:

   ```
     Questionnaire:   http://localhost:8417/
     Admin dashboard: http://localhost:8417/admin
   ```

   If port 8417 is busy, the next free port is used, so **always use the address the terminal prints.**
   Keep the terminal window open; closing it stops the questionnaire.

To keep settings instead of typing them each time, copy `.env.example` to `.env` in the same folder and edit it.

| Setting (`.env` or environment) | Command-line option  | Default                 | Purpose |
|---------------------------------|----------------------|-------------------------|---------|
| `ADMIN_PASSWORD`                | `--admin-password`   | *(unset: admin is off)* | Password for the `/admin` dashboard |
| `PORT`                          | `--port`             | `8417`, then the next free port | Port to listen on. A port you set is used exactly or not at all |
| `HOST`                          | `--host`             | `127.0.0.1`             | `0.0.0.0` lets other machines connect |
| `DB_FILE`                       | `--db`               | `./data/responses.db`   | SQLite database file |
| `BRAND_NAME`                    | `--brand`            | *(empty)*               | Organization name shown in the header |
| `CONTACT_EMAIL`                 | `--contact`          | *(empty)*               | Contact address shown to respondents |
| `OPEN_BROWSER=0`                | `--no-open`          | browser opens           | Don't open a browser on start |

### If it doesn't start

| What you see | What to do |
|--------------|------------|
| `This questionnaire needs Node.js 22.13 or later` | Install the current LTS from nodejs.org, then close and reopen the terminal. |
| `'npm' is not recognized` / `command not found: npm` | Node.js isn't installed or the terminal was opened before installing it. |
| `Missing script: "start"` or `Cannot find module` | The terminal isn't in the project folder. `cd` into the folder that contains `server.js`. |
| `Port … is already in use` | You set a port that another program uses. Pick another: `npm start -- --port 9000`. |
| The browser shows a different app | Use the exact address printed in the terminal, including the port number. |

### Run it on a server

So people on other computers can use it, run it on a server with `HOST=0.0.0.0`, or use Docker:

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
lib/preflight.js          Node version check and settings (.env, command line)
data/questionnaire.json   All questions, guidance, and answer options
public/index.html, app.js Respondent form
public/admin.html, admin.js Admin dashboard
public/rules.js           Completion, gating, and scoring rules (shared by browser and server)
public/report.js          Read-only summary and answer views
test/api.test.js          API tests
```

Responses are self-reported and preliminary. They support planning conversations and do not replace a
formal security assessment.
