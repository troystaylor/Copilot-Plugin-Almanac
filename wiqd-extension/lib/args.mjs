import { AlmanacError } from './errors.mjs';

/**
 * Minimal argv parser for the internal `almanac` binary.
 * `spec.options` maps a long option name to 'string' | 'int' | 'bool'.
 * Everything after `--` is positional, which lets values such as "-x" through.
 */
export function parseArgs(argv, spec) {
  const values = {};
  const positionals = [];
  let rest = false;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (rest || !token.startsWith('--') || token === '--') {
      if (!rest && token === '--') rest = true;
      else positionals.push(token);
      continue;
    }

    const equals = token.indexOf('=');
    const name = token.slice(2, equals === -1 ? undefined : equals);
    if (name === 'json') continue;
    const kind = spec.options[name];
    if (!kind) {
      throw new AlmanacError('UNKNOWN_OPTION', `Unknown option --${name}.`, {
        remediation: [`Valid options: ${Object.keys(spec.options).map((key) => `--${key}`).join(', ') || '(none)'}`]
      });
    }
    if (kind === 'bool') {
      values[name] = equals === -1 ? true : !['false', '0', 'no'].includes(token.slice(equals + 1).toLowerCase());
      continue;
    }

    let raw;
    if (equals !== -1) raw = token.slice(equals + 1);
    else {
      raw = argv[index + 1];
      index += 1;
    }
    if (raw === undefined || raw === '') {
      throw new AlmanacError('MISSING_OPTION_VALUE', `Option --${name} requires a value.`);
    }
    if (kind === 'int') {
      const number = Number(raw);
      if (!Number.isInteger(number)) {
        throw new AlmanacError('INVALID_NUMBER', `Option --${name} must be a whole number (got "${raw}").`);
      }
      values[name] = number;
    } else {
      values[name] = raw;
    }
  }

  const { min = 0, max = 0, label = 'argument' } = spec.positionals ?? {};
  if (positionals.length < min) {
    throw new AlmanacError('MISSING_ARGUMENT', `Missing required ${label}.`);
  }
  if (positionals.length > max) {
    throw new AlmanacError('TOO_MANY_ARGUMENTS', `Unexpected extra argument "${positionals[max]}".`);
  }
  return { values, positionals };
}
