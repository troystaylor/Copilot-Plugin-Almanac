// Stand-in for the wiqd CLI. Records every invocation and creates the files the real commands would.
// FAKE_WIQD_LOG: file that receives one JSON line per call.
// FAKE_WIQD_FAIL: comma-separated skill/connector names whose "add" fails.
// FAKE_WIQD_FAIL_CREATE: set to 1 to make "plugin create" fail.
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const option = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

if (process.env.FAKE_WIQD_LOG) {
  appendFileSync(process.env.FAKE_WIQD_LOG, `${JSON.stringify({ args, cwd: process.cwd() })}\n`);
}

const succeed = (data) => {
  process.stdout.write(JSON.stringify({ status: 'success', data }));
};
const fail = (message) => {
  process.stdout.write(JSON.stringify({ status: 'error', exitCode: 1, error: { message, code: 'FAKE_FAILURE' } }));
  process.exit(1);
};

const [group, verb, kind] = args;
if (group === 'plugin' && verb === 'create') {
  if (process.env.FAKE_WIQD_FAIL_CREATE === '1') fail('create exploded');
  const project = join(option('output'), option('name'));
  mkdirSync(join(project, 'appPackage'), { recursive: true });
  succeed({ path: project });
} else if (group === 'plugin' && verb === 'add' && kind === 'skill') {
  const name = option('name');
  if ((process.env.FAKE_WIQD_FAIL ?? '').split(',').includes(name)) fail(`cannot add ${name}`);
  const folder = `appPackage/skills/${name.toLowerCase()}`;
  const directory = join(option('folder'), folder);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'SKILL.md'),
    `---\nname: ${name}\ndescription: One-sentence description of what this skill does and when Copilot should use it.\n---\n\n# ${name}\n`
  );
  succeed({ name, folder });
} else if (group === 'plugin' && verb === 'add' && kind === 'connector') {
  const name = option('name');
  if ((process.env.FAKE_WIQD_FAIL ?? '').split(',').includes(name)) fail(`cannot add ${name}`);
  succeed({ name, url: option('url') });
} else {
  fail(`unexpected invocation: ${args.join(' ')}`);
}
