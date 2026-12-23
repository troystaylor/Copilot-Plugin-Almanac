import { test } from "node:test";
import assert from "node:assert/strict";
import { computeRelated } from "../scripts/lib/related.mjs";
import { plugin, skill } from "./helpers.mjs";

const p = (slug, name, extra = {}) => ({ ...plugin(`id-${slug}`, name, { publisher: `Pub ${slug}`, ...extra }), slug });

const SET = [
  p("legal-search", "Legal Search", { shortDescription: "Search case law and statutes.", tags: ["Legal and HR"], skills: [skill("find-case-law")] }),
  p("case-finder", "Case Finder", { shortDescription: "Find court cases and statutes.", tags: ["Legal and HR"], skills: [skill("find-case-law")] }),
  p("contract-ai", "Contract AI", { shortDescription: "Review contracts and clauses.", tags: ["Legal and HR"] }),
  p("fx-rates", "FX Rates", { shortDescription: "Currency exchange rates.", tags: ["Accounting and finance"] }),
  p("loneliest", "Loneliest", { shortDescription: "Unrelated astronomy telescope scheduling.", tags: ["Reference"] }),
];

test("plugins about the same thing are related, the closest first, and never to themselves", () => {
  const r = computeRelated(SET);
  const legal = r.get("legal-search").related;
  assert.equal(legal[0], "case-finder");
  assert.ok(!legal.includes("legal-search"));
  assert.ok(!legal.includes("fx-rates"));
  assert.deepEqual(r.get("loneliest").related, []);
});

test("the answer is the same every time", () => {
  assert.deepEqual([...computeRelated(SET)], [...computeRelated([...SET].reverse())].sort((a, b) => SET.findIndex((x) => x.slug === a[0]) - SET.findIndex((x) => x.slug === b[0])));
});

test("at most `max` are returned, and plugins without a slug are skipped", () => {
  const many = Array.from({ length: 12 }, (_, i) => p(`legal-${i}`, `Legal Helper ${i}`, { shortDescription: "Search case law and statutes.", tags: ["Legal and HR"] }));
  const r = computeRelated([...many, { ...plugin("x", "No slug"), shortDescription: "Search case law" }], { max: 3 });
  assert.equal(r.get("legal-0").related.length, 3);
  assert.ok(![...r.keys()].includes(undefined));
  assert.equal(r.size, 12);
});

test("other plugins from the same publisher are listed newest first, without repeating the related ones", () => {
  const mine = [
    p("a", "Alpha Mail", { publisher: "Contoso", updated: "2026-12-01T00:00:00Z", shortDescription: "Mail triage assistant." }),
    p("b", "Beta Calendar", { publisher: "Contoso", updated: "2026-12-20T00:00:00Z", shortDescription: "Calendar planning." }),
    p("c", "Gamma Mail", { publisher: "Contoso", updated: "2026-12-10T00:00:00Z", shortDescription: "Mail triage assistant." }),
    p("z", "Zeta", { publisher: "Other", shortDescription: "Something else." }),
  ];
  const a = computeRelated(mine).get("a");
  assert.ok(a.related.includes("c"));
  assert.deepEqual(a.morePublisher, ["b"], "c is related, so it is not repeated");
  assert.deepEqual(computeRelated(mine).get("z").morePublisher, []);
});

test("a publisher with too many plugins is too broad to list", () => {
  const big = Array.from({ length: 25 }, (_, i) => p(`m${i}`, `Thing ${i}`, { publisher: "Microsoft Corporation", shortDescription: `Distinct topic number ${i} wombat${i}.` }));
  assert.deepEqual(computeRelated(big).get("m0").morePublisher, []);
});

test("it is fast enough to run on every build", () => {
  const big = Array.from({ length: 1500 }, (_, i) => p(`s${i}`, `Plugin ${i % 97} ${i % 13}`, { shortDescription: `Does thing ${i % 41} for team ${i % 23}.`, tags: [`Tag ${i % 7}`] }));
  const start = Date.now();
  computeRelated(big);
  assert.ok(Date.now() - start < 5000, `took ${Date.now() - start} ms`);
});
