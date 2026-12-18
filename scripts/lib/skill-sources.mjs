// Records where each skill's published files live on Microsoft's public skill CDN.
//
// Graph gives every skill a public_skill_path. The folder holds an index.json that lists the skill's files
// (files/SKILL.md plus any references). The files themselves are not copied: the site links to them and
// fetches them from the CDN when someone opens or downloads a plugin's starter project.
const HEADERS = { "User-Agent": "copilot-plugin-almanac-skill-sync" };
const MAX_FILES = 40;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const SAFE_PATH = /^files\/[A-Za-z0-9._@ +()-]+(\/[A-Za-z0-9._@ +()-]+)*$/;

async function readIndex(sourceUrl) {
  const r = await fetch(`${sourceUrl}/index.json`, { headers: HEADERS, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) return null;
  const index = await r.json();
  const files = (index.files ?? [])
    .filter((f) => typeof f.path === "string" && SAFE_PATH.test(f.path) && !f.path.split("/").includes(".."))
    .filter((f) => Number.isFinite(f.size) && f.size <= MAX_FILE_BYTES)
    .map((f) => ({ path: f.path, size: f.size }))
    .slice(0, MAX_FILES);
  return files.some((f) => f.path === "files/SKILL.md") ? files : null;
}

/** Adds `files` to each skill that has a published folder, and drops `sourceUrl` where there is none. */
export async function addSkillSources(plugins, concurrency = 8) {
  const skills = plugins.flatMap((p) => p.skills);
  const queue = skills.filter((s) => s.sourceUrl);
  let next = 0;
  let withFiles = 0;
  let files = 0;

  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (next < queue.length) {
        const skill = queue[next++];
        try {
          const list = await readIndex(skill.sourceUrl);
          if (list) {
            skill.files = list;
            withFiles++;
            files += list.length;
            continue;
          }
        } catch {
          // Fall through: a skill whose folder cannot be read is listed without published files.
        }
        delete skill.sourceUrl;
      }
    }),
  );

  for (const s of skills) if (!s.files) delete s.sourceUrl;
  return { total: skills.length, withFiles, files };
}
