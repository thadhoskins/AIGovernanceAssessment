'use strict';
/*
 * Runs before anything else so that startup problems give a clear message:
 *  - checks the Node.js version (node:sqlite needs 22.13 or later),
 *  - hides Node's "SQLite is experimental" warning,
 *  - reads settings from a .env file and from command-line options, so no
 *    shell-specific syntax (VAR=value) is needed on Windows.
 */
const fs = require('node:fs');
const path = require('node:path');

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error('This questionnaire needs Node.js 22.13 or later. You have ' + process.version + '.');
  console.error('Install the current LTS version from https://nodejs.org and run "npm start" again.');
  process.exit(1);
}

// Hide only the SQLite experimental warning; keep every other warning.
const emitWarning = process.emitWarning;
process.emitWarning = function (warning, ...rest) {
  const text = typeof warning === 'string' ? warning : warning && warning.message;
  const type = typeof rest[0] === 'string' ? rest[0] : rest[0] && rest[0].type;
  if (type === 'ExperimentalWarning' && /SQLite/i.test(text || '')) return;
  return emitWarning.call(process, warning, ...rest);
};

/** Reads KEY=value lines from .env (if present). Real environment variables win. */
function loadEnvFile(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return false; }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    if (process.env[key] === undefined) process.env[key] = val;
  }
  return true;
}

/** Command-line options: --port 9000 --admin-password secret --host 0.0.0.0 --no-open */
function loadArgs(argv) {
  const map = { '--port': 'PORT', '--host': 'HOST', '--admin-password': 'ADMIN_PASSWORD', '--db': 'DB_FILE', '--brand': 'BRAND_NAME', '--contact': 'CONTACT_EMAIL' };
  for (let i = 0; i < argv.length; i++) {
    let [flag, value] = argv[i].split(/=(.*)/s);
    if (flag === '--no-open') { process.env.OPEN_BROWSER = '0'; continue; }
    if (!map[flag]) continue;
    if (value === undefined) value = argv[++i];
    if (value !== undefined) process.env[map[flag]] = value;
  }
}

function init(rootDir) {
  loadArgs(process.argv.slice(2));
  return loadEnvFile(path.join(rootDir, '.env'));
}

module.exports = { init };
