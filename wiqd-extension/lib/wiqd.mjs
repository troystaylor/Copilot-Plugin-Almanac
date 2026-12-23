import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { AlmanacError, EXIT } from './errors.mjs';

const IS_WINDOWS = process.platform === 'win32';
export const DEFAULT_WIQD_TIMEOUT_MS = 180000;

const WINDOWS_NAMES = ['wiqd.cmd', 'wiqd.exe', 'wiqd.bat'];

/** Reads the node script an npm .cmd shim launches, like the wiqd host does. */
function scriptFromNpmShim(shimPath) {
  let content;
  try {
    content = readFileSync(shimPath, 'utf8');
  } catch {
    return null;
  }
  const matches = [...content.matchAll(/"%~?dp0%?[\\/](?<rel>[^"]+?\.(?:js|mjs|cjs))"/gi)];
  const relative = matches.at(-1)?.groups?.rel;
  return relative ? join(dirname(shimPath), ...relative.split(/[\\/]/).filter(Boolean)) : null;
}

/** Turns a path to a wiqd launcher into a command + leading args that can be spawned without a shell. */
function toLaunch(file) {
  const lower = file.toLowerCase();
  if (/\.(?:js|mjs|cjs)$/.test(lower)) return { command: process.execPath, prefix: [file] };
  if (IS_WINDOWS && /\.(?:cmd|bat)$/.test(lower)) {
    const script = scriptFromNpmShim(file);
    return script && existsSync(script) ? { command: process.execPath, prefix: [script] } : null;
  }
  if (IS_WINDOWS && !lower.endsWith('.exe')) return null;
  return { command: file, prefix: [] };
}

function searchPath(env) {
  const names = IS_WINDOWS ? WINDOWS_NAMES : ['wiqd'];
  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)) {
    for (const name of names) {
      const candidate = join(dir, name);
      if (existsSync(candidate)) {
        const launch = toLaunch(candidate);
        if (launch) return launch;
      }
    }
  }
  return null;
}

/**
 * Finds the wiqd CLI. ALMANAC_WIQD_PATH wins; otherwise `wiqd` on PATH.
 * Missing wiqd is a configuration error (exit 2).
 */
export function resolveWiqd(env = process.env) {
  const override = (env.ALMANAC_WIQD_PATH ?? '').trim();
  if (override) {
    const file = resolve(override);
    const launch = existsSync(file) && statSync(file).isFile() ? toLaunch(file) : null;
    if (launch) return launch;
    throw new AlmanacError('WIQD_NOT_FOUND', 'ALMANAC_WIQD_PATH does not point at a runnable wiqd launcher.', {
      exitCode: EXIT.CONFIG,
      details: [['ALMANAC_WIQD_PATH', override]],
      remediation: ['Point ALMANAC_WIQD_PATH at wiqd.cmd, wiqd.exe, or wiqd.js, or unset it to search PATH.']
    });
  }
  const found = searchPath(env);
  if (found) return found;
  throw new AlmanacError('WIQD_NOT_FOUND', 'Could not find the wiqd CLI to run "wiqd plugin create".', {
    exitCode: EXIT.CONFIG,
    remediation: ['Put wiqd on your PATH, or set ALMANAC_WIQD_PATH to its launcher (for example wiqd.cmd).']
  });
}

function parseJson(stdout) {
  const text = stdout.trim();
  for (const candidate of [text, text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)]) {
    if (!candidate) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      /* try the next candidate */
    }
  }
  return null;
}

/**
 * Runs `wiqd <args> --json` and resolves with the parsed envelope.
 * Never rejects for a failing wiqd; callers inspect `ok` and `message`.
 */
export function runWiqd(launch, args, { env = process.env, cwd, timeoutMs = DEFAULT_WIQD_TIMEOUT_MS } = {}) {
  const childEnv = { ...env, WIQD_NO_UPDATE_NOTIFIER: '1' };
  for (const name of ['WIQD_FORMAT', 'WIQD_ERROR_ENVELOPE', 'WIQD_INTERACTIVE', 'WIQD_VERBOSE']) delete childEnv[name];

  return new Promise((resolvePromise) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let child;
    try {
      child = spawn(launch.command, [...launch.prefix, ...args, '--json', '--no-banner'], {
        cwd,
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      });
    } catch (error) {
      resolvePromise({ ok: false, code: null, message: `Could not start wiqd: ${error.message}`, json: null });
      return;
    }
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', (error) => {
      clearTimeout(timer);
      resolvePromise({ ok: false, code: null, message: `Could not start wiqd: ${error.message}`, json: null });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const json = parseJson(stdout);
      const ok = code === 0 && json?.status !== 'error';
      let message = '';
      if (!ok) {
        message =
          (timedOut && `wiqd did not finish within ${Math.round(timeoutMs / 1000)}s.`) ||
          json?.error?.message ||
          stderr.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' ') ||
          `wiqd exited with code ${code}.`;
      }
      resolvePromise({ ok, code, message, json });
    });
  });
}
