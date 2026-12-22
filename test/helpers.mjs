// Small builders for test data.
export const plugin = (id, name, extra = {}) => ({
  id,
  name,
  publisher: "Publisher",
  publisherType: "partner",
  shortDescription: `${name} summary`,
  description: `${name} description`,
  tags: [],
  connectors: [],
  skills: [],
  ...extra,
});

export const skill = (name, description = "d", files = [{ path: "files/SKILL.md", size: 10 }]) => ({ name, description, files });

export const catalog = (plugins, generatedAt = "2026-12-20T11:00:00Z") => ({ generatedAt, plugins });
