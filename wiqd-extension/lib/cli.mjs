import { parseArgs } from './args.mjs';
import { resolveConfig, VERSION } from './config.mjs';
import { AlmanacError, EXIT, toWiqdErrorDocument } from './errors.mjs';
import { changes, changesSpec } from './commands/changes.mjs';
import { doctor, doctorSpec } from './commands/doctor.mjs';
import { scaffold, scaffoldSpec } from './commands/scaffold.mjs';
import { search, searchSpec } from './commands/search.mjs';
import { show, showSpec } from './commands/show.mjs';

const camel = (name) => name.replace(/-([a-z])/g, (_match, char) => char.toUpperCase());

/** Command table: how to parse argv and how to map it onto the command function. */
const COMMANDS = {
  search: { spec: searchSpec, run: search, map: (v, p) => ({ ...camelKeys(v), text: p[0] }) },
  show: { spec: showSpec, run: show, map: (_v, p) => ({ query: p[0] }) },
  changes: { spec: changesSpec, run: changes, map: (v) => camelKeys(v) },
  scaffold: { spec: scaffoldSpec, run: scaffold, map: (v, p) => ({ ...camelKeys(v), query: p[0] }) },
  doctor: { spec: doctorSpec, run: doctor, map: () => ({}) }
};

function camelKeys(values) {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [camel(key), value]));
}

const USAGE = `almanac ${VERSION} - internal command runner for the wiqd "almanac" extension

Usage: almanac <command> [options] [--] [argument]

Commands: ${Object.keys(COMMANDS).join(', ')}
Prints one JSON document ({ data, view }) on success or { wiqdError } on failure.
Run "wiqd almanac --help" for the user-facing options.
`;

/**
 * Runs the internal binary. Writes exactly one JSON document to `io.stdout`
 * and returns the process exit code (0, 1 or 2).
 */
export async function main(argv, { env = process.env, stdout = process.stdout, stderr = process.stderr, fetchImpl, now = () => new Date() } = {}) {
  const [name, ...rest] = argv;
  if (!name || name === '--help' || name === '-h') {
    stdout.write(USAGE);
    return EXIT.OK;
  }
  try {
    const command = COMMANDS[name];
    if (!command) {
      throw new AlmanacError('UNKNOWN_COMMAND', `Unknown command "${name}".`, {
        remediation: [`Available commands: ${Object.keys(COMMANDS).join(', ')}`]
      });
    }
    const { values, positionals } = parseArgs(rest, command.spec);
    const config = resolveConfig(env);
    const ctx = {
      config,
      env,
      now,
      http: fetchImpl ? { fetchImpl } : {},
      progress: (message) => stderr.write(`almanac: ${message}\n`)
    };
    const result = await command.run(command.map(values, positionals), ctx);
    stdout.write(`${JSON.stringify(result)}\n`);
    return EXIT.OK;
  } catch (error) {
    const failure =
      error instanceof AlmanacError
        ? error
        : new AlmanacError('ALMANAC_INTERNAL_ERROR', `Unexpected error: ${error?.message ?? error}`);
    stdout.write(`${JSON.stringify(toWiqdErrorDocument(failure))}\n`);
    return failure.exitCode;
  }
}
