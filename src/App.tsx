import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Badge,
  Body1,
  Button,
  Caption1,
  Card,
  CardHeader,
  LargeTitle,
  Link,
  MessageBar,
  MessageBarBody,
  MessageBarTitle,
  SearchBox,
  Select,
  Spinner,
  Subtitle1,
  Text,
  Title1,
  Title3,
  ToggleButton,
  tokens,
} from "@fluentui/react-components";
import { AppsAddIn24Filled, ArrowLeft20Regular, MailRegular } from "@fluentui/react-icons";
import { track, trackReferrer } from "./analytics";
import { usDate, usDateTime } from "./dates";
import { PluginIcon } from "./PluginIcon";
import { FileBrowser } from "./FileBrowser";
import { Changelog } from "./Changelog";
import { SubscribeDialog } from "./SubscribeForm";
import { SiteMenu } from "./SiteMenu";
import { buildScaffold, slug, zipScaffold, type BuildProgress, type ScaffoldFile } from "./scaffold";
import { SANDBOX_DOC_URL, SANDBOX_POINTS, SCRIPT_REVIEW_NOTE, scriptsInPlugin } from "./scriptNotes";
import { PUBLISHER_LABELS, type Catalog, type Plugin, type Popularity, type PublisherType } from "./types";

const PAGE_SIZE = 12;
const PAGE_MORE = 24;

type SortKey = "name" | "updated" | "added" | "popular" | "skills";
const SORT_LABELS: Record<SortKey, string> = {
  name: "Name (A–Z)",
  updated: "Recently updated",
  added: "Newly added",
  popular: "Most popular",
  skills: "Most skills",
};

/** Orders plugins for the chosen sort. `rank` maps a slug to its place in the popularity order (0 is the most popular). */
function compareBy(sort: SortKey, rank: Map<string, number>): (a: Plugin, b: Plugin) => number {
  const byName = (a: Plugin, b: Plugin) => a.name.localeCompare(b.name);
  const byUpdated = (a: Plugin, b: Plugin) => (b.updated ?? "").localeCompare(a.updated ?? "");
  if (sort === "updated") return (a, b) => byUpdated(a, b) || byName(a, b);
  // Plugins the Almanac has no first-seen date for come after the ones it does, most recently updated first.
  if (sort === "added") return (a, b) => (b.addedOn ?? "").localeCompare(a.addedOn ?? "") || byUpdated(a, b) || byName(a, b);
  if (sort === "popular") {
    const place = (p: Plugin) => rank.get(slugOf(p)) ?? Number.MAX_SAFE_INTEGER;
    return (a, b) => place(a) - place(b) || byUpdated(a, b) || byName(a, b);
  }
  if (sort === "skills") return (a, b) => b.skills.length - a.skills.length || byName(a, b);
  return byName;
}const REPO_URL = "https://github.com/troystaylor/Copilot-Plugin-Almanac";
const WIQD_URL = "https://microsoft.github.io/wiqd/";

const slugOf = (p: Plugin) => p.slug ?? p.id;

/** The plugin's slug in the address (/plugins/<slug>/), or null on the home page. */
function slugFromPath(): string | null {
  const m = /^\/plugins\/([^/]+)\/?$/.exec(window.location.pathname);
  return m ? decodeURIComponent(m[1]) : null;
}

const CHANGELOG_PATH = "/changelog/";
const onChangelogPath = () => /^\/changelog\/?$/.test(window.location.pathname);

function matches(plugin: Plugin, q: string): boolean {
  if (!q) return true;
  const hay = [
    plugin.name,
    plugin.publisher,
    plugin.shortDescription,
    ...plugin.tags,
    ...plugin.skills.flatMap((s) => [s.name, s.description]),
  ]
    .join(" ")
    .toLowerCase();
  return q.toLowerCase().split(/\s+/).every((term) => hay.includes(term));
}

function counts(p: Plugin): string {
  const parts: string[] = [];
  if (p.connectors.length) parts.push(`${p.connectors.length} MCP`);
  if (p.skills.length) parts.push(`${p.skills.length} skills`);
  return parts.join(" · ");
}

export function App() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [type, setType] = useState<PublisherType | "all">("all");
  const [tag, setTag] = useState<string | null>(null);
  const [selectedSlug, setSelectedSlug] = useState<string | null>(slugFromPath);
  const [showChangelog, setShowChangelog] = useState(onChangelogPath);
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [showRemoved, setShowRemoved] = useState(false);
  const [sort, setSort] = useState<SortKey>("updated");
  const [popularity, setPopularity] = useState<Popularity | null>(null);
  // How the visitor reached the plugin they are looking at, for usage reporting: the list, a search, the popular section, or a direct link.
  const via = useRef<string>("direct");

  /** Opens a plugin (or the home page for null) at its own address, so it can be linked to and indexed. */
  const select = useCallback((p: Plugin | null, how = "list") => {
    via.current = how;
    window.history.pushState({}, "", p ? `/plugins/${encodeURIComponent(slugOf(p))}/` : "/");
    setSelectedSlug(p ? slugOf(p) : null);
    setShowChangelog(false);
    window.scrollTo(0, 0);
  }, []);

  const openChangelog = useCallback(() => {
    window.history.pushState({}, "", CHANGELOG_PATH);
    setSelectedSlug(null);
    setShowChangelog(true);
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const onPop = () => {
      via.current = "history";
      setSelectedSlug(slugFromPath());
      setShowChangelog(onChangelogPath());
      window.scrollTo(0, 0);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const load = useCallback(() => {
    setError(null);
    fetch("/data/catalog.json")
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const loaded = (await r.json()) as Catalog;
        setCatalog(loaded);
        // Links from before plugins had their own addresses looked like /#/plugin/<id>.
        const legacy = /^#\/plugin\/(.+)$/.exec(window.location.hash);
        const old = legacy && loaded.plugins.find((p) => p.id === decodeURIComponent(legacy[1]));
        if (old) {
          window.history.replaceState({}, "", `/plugins/${encodeURIComponent(slugOf(old))}/`);
          setSelectedSlug(slugOf(old));
        }
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(load, [load]);

  useEffect(() => {
    fetch("/archive/popularity.json")
      .then((r) => (r.ok ? (r.json() as Promise<Popularity>) : null))
      .then(setPopularity)
      .catch(() => undefined);
  }, []);

  const removedPlugins = catalog?.removed ?? [];

  const tags = useMemo(
    () => [...new Set((catalog?.plugins ?? []).flatMap((p) => p.tags))].sort(),
    [catalog],
  );

  const popularRank = useMemo(() => new Map((popularity?.order ?? []).map((s, i) => [s, i])), [popularity]);

  const results = useMemo(
    () =>
      (showRemoved ? removedPlugins : catalog?.plugins ?? [])
        .filter(
          (p) =>
            (type === "all" || p.publisherType === type) &&
            (!tag || p.tags.includes(tag)) &&
            matches(p, query),
        )
        .sort(compareBy(sort, popularRank)),
    [catalog, removedPlugins, showRemoved, query, type, tag, sort, popularRank],
  );

  useEffect(() => setVisible(PAGE_SIZE), [query, type, tag, showRemoved, sort]);

  const selected = [...(catalog?.plugins ?? []), ...removedPlugins].find((p) => slugOf(p) === selectedSlug) ?? null;

  // After moving between the list and a plugin page, put focus on the new page heading so keyboard and screen reader users
  // are not left on an element that has gone. Not done for the first page load.
  const viewKey = selectedSlug ?? (showChangelog ? "changelog" : null);
  const shownView = useRef(viewKey);
  useEffect(() => {
    if (shownView.current === viewKey) return;
    shownView.current = viewKey;
    document.querySelector<HTMLElement>("main h1")?.focus({ preventScroll: true });
  }, [viewKey]);

  // Usage counts. A plugin view is recorded once each time a different plugin page opens.
  const lastView = useRef<string | null>(null);
  useEffect(() => {
    if (!catalog) return;
    if (!selectedSlug) {
      const name = showChangelog ? "changelog" : "home";
      if (lastView.current === name) return;
      lastView.current = name;
      track(`${name}_view`, { referrer: trackReferrer() });
      return;
    }
    if (!selected || lastView.current === selected.id) return;
    lastView.current = selected.id;
    track("plugin_view", {
      slug: slugOf(selected),
      name: selected.name,
      publisherType: selected.publisherType,
      removed: Boolean(selected.removed),
      via: via.current,
      referrer: via.current === "direct" ? trackReferrer() : undefined,
    });
    via.current = "list";
  }, [catalog, selected, selectedSlug, showChangelog]);

  useEffect(() => {
    const term = query.trim().toLowerCase();
    if (term.length < 2) return;
    const timer = window.setTimeout(() => track("search", { term: term.slice(0, 80), results: results.length }), 1500);
    return () => window.clearTimeout(timer);
  }, [query, results.length]);

  useEffect(() => {
    if (type !== "all") track("filter", { kind: "publisherType", value: type });
  }, [type]);
  useEffect(() => {
    if (sort !== "name") track("filter", { kind: "sort", value: sort });
  }, [sort]);
  useEffect(() => {
    if (tag) track("filter", { kind: "category", value: tag });
  }, [tag]);

  // Clicks that leave the site (setup docs, skill sources, privacy and terms links), with the plugin they came from.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || !a.href || !/^https?:/.test(a.href) || a.host === window.location.host) return;
      const u = new URL(a.href);
      track("outbound_click", { host: u.hostname, path: u.pathname.slice(0, 120), slug: slugFromPath() ?? undefined });
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  useEffect(() => {
    document.title = selected
      ? `${selected.name}${selected.removed ? " (removed)" : ""} | Copilot Plugin Almanac`
      : showChangelog
        ? "Changelog | Copilot Plugin Almanac"
        : "Copilot Plugin Almanac";
  }, [selected, showChangelog]);

  const popularPlugins = useMemo(() => {
    const bySlug = new Map((catalog?.plugins ?? []).map((p) => [slugOf(p), p]));
    return (popularity?.top ?? []).flatMap((s) => bySlug.get(s) ?? []);
  }, [catalog, popularity]);

  const totals = useMemo(() => {
    const plugins = catalog?.plugins ?? [];
    return {
      plugins: plugins.length,
      mcp: plugins.reduce((n, p) => n + p.connectors.length, 0),
      skills: plugins.reduce((n, p) => n + p.skills.length, 0),
    };
  }, [catalog]);

  return (
    <>
      <a
        className="skip-link"
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("main")?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="topbar">
        <div className="topbar-inner">
          <span className="brand">
            <Button
              appearance="transparent"
              icon={<AppsAddIn24Filled color={tokens.colorBrandForeground1} />}
              onClick={() => select(null)}
            >
              <Text weight="semibold" size={500}>
                Copilot Plugin Almanac
              </Text>
            </Button>
            {catalog && (
              <Badge
                appearance="tint"
                shape="rounded"
                size="large"
                aria-label={`${totals.plugins} plugins, ${totals.mcp} MCP servers and ${totals.skills} skills in the catalog`}
              >
                {totals.plugins.toLocaleString()} plugins<span className="badge-more"> · {totals.mcp.toLocaleString()} MCP servers ·{" "}
                {totals.skills.toLocaleString()} skills</span>
              </Badge>
            )}
          </span>
          <span className="topnav">
            <SubscribeDialog plugins={catalog?.plugins} />
            <SiteMenu page={selected ? "other" : showChangelog ? "changelog" : "home"} onHome={() => select(null)} onChangelog={openChangelog} />
          </span>
        </div>
      </header>

      <div className="page">
        {!catalog && (
          <main id="main" tabIndex={-1}>
            {error && (
              <MessageBar intent="error" layout="multiline">
                <MessageBarBody>
                  <MessageBarTitle>The catalog couldn't be loaded</MessageBarTitle>
                  This is usually a brief connection problem ({error}). <Button size="small" onClick={load}>Try again</Button> If it keeps
                  happening, email <Link href="mailto:troy@troystaylor.com">troy@troystaylor.com</Link>.
                </MessageBarBody>
              </MessageBar>
            )}
            {!error && <Spinner label="Loading…" />}
          </main>
        )}

        {catalog && !selected && showChangelog && (
          <main id="main" tabIndex={-1}>
            <Changelog catalog={catalog} onOpen={(p) => select(p, "changelog")} />
          </main>
        )}

        {catalog && !selected && !showChangelog && (
          <main id="main" tabIndex={-1}>
            {selectedSlug && (
              <MessageBar intent="warning">
                <MessageBarBody>
                  That plugin isn't in the catalog. It may have been removed or renamed.{" "}
                  <Link href="/" onClick={(e) => { e.preventDefault(); select(null); }}>
                    Back to all plugins
                  </Link>
                </MessageBarBody>
              </MessageBar>
            )}
            <section className="hero">
              <LargeTitle as="h1" tabIndex={-1}>
                Every Copilot plugin, in detail
              </LargeTitle>
              <Subtitle1 as="p">Browse plugins, connectors and the skills inside them.</Subtitle1>
              <Body1 as="p" className="hero-note">
                Want to build one?{" "}
                <Link href={`${WIQD_URL}getting-started/quickstart/`} target="_blank" rel="noopener noreferrer">
                  Start with Work IQ Dev Tools
                </Link>
                , or open any plugin and download a ready-to-edit project. See what's new in the{" "}
                <Link
                  href={CHANGELOG_PATH}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    openChangelog();
                  }}
                >
                  changelog
                </Link>
                .
              </Body1>
            </section>

            {popularPlugins.length > 0 && !query && !tag && type === "all" && !showRemoved && (
              <section>
                <Title1 as="h2" className="finder-title">
                  Popular plugins
                </Title1>
                <ul className="cards">
                  {popularPlugins.map((p) => (
                    <li key={p.id}>
                      <PluginCard plugin={p} subtitle={counts(p)} onOpen={() => select(p, "popular")} />
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section>
              <Title1 as="h2" className="finder-title">
                Find your next plugin
              </Title1>
              <SearchBox
                className="search"
                size="large"
                aria-label="Search plugins and skills"
                placeholder="Search by task, plugin, skill or publisher"
                value={query}
                onChange={(_, data) => setQuery(data.value)}
              />

              <div className="filterrow">
                <div className="chips" role="group" aria-label="Categories">
                  <ToggleButton
                    shape="circular"
                    checked={tag === null && !showRemoved}
                    onClick={() => {
                      setTag(null);
                      setShowRemoved(false);
                    }}
                  >
                    All
                  </ToggleButton>
                  {tags.map((t) => (
                    <ToggleButton
                      key={t}
                      shape="circular"
                      checked={t === tag}
                      onClick={() => {
                        setTag(t === tag ? null : t);
                        setShowRemoved(false);
                      }}
                    >
                      {t}
                    </ToggleButton>
                  ))}
                  {removedPlugins.length > 0 && (
                    <ToggleButton
                      shape="circular"
                      checked={showRemoved}
                      onClick={() => {
                        setShowRemoved(!showRemoved);
                        setTag(null);
                      }}
                    >
                      Removed ({removedPlugins.length})
                    </ToggleButton>
                  )}
                </div>
                <Select
                  aria-label="Publisher type"
                  value={type}
                  onChange={(_, data) => setType(data.value as PublisherType | "all")}
                >
                  <option value="all">All publishers</option>
                  {(Object.keys(PUBLISHER_LABELS) as PublisherType[]).map((t) => (
                    <option key={t} value={t}>
                      {PUBLISHER_LABELS[t]}
                    </option>
                  ))}
                </Select>
                <Select aria-label="Sort by" value={sort} onChange={(_, data) => setSort(data.value as SortKey)}>
                  {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => (
                    <option key={k} value={k}>
                      Sort: {SORT_LABELS[k]}
                    </option>
                  ))}
                </Select>
              </div>

              <Text as="h3" weight="semibold" className="sectionhead" aria-live="polite" aria-atomic="true">
                {showRemoved ? "Removed plugins" : tag ?? "All plugins"} <span className="count">({results.length})</span>
              </Text>
              {showRemoved && (
                <Body1 as="p">
                  These plugins are no longer in the catalog. Their pages are kept as a record that they existed.
                </Body1>
              )}
              {results.length === 0 && <Body1>No plugins match your search.</Body1>}
              <ul className="cards">
                {results.slice(0, visible).map((p) => (
                  <li key={p.id}>
                    <PluginCard
                      plugin={p}
                      subtitle={
                        p.removed
                          ? `Removed ${usDate(p.removed.on)}`
                          : sort === "updated" && p.updated
                            ? `Updated ${usDate(p.updated)}${p.version ? ` · v${p.version}` : ""}`
                            : sort === "added" && p.addedOn
                              ? `Added ${usDate(p.addedOn)}`
                              : counts(p)
                      }
                      showCategory
                      onOpen={() => select(p, query.trim() ? "search" : "list")}
                    />
                  </li>
                ))}
              </ul>
              {results.length > visible && (
                <div className="showmore">
                  <Button onClick={() => setVisible(visible + PAGE_MORE)}>
                    Show more ({results.length - visible} remaining)
                  </Button>
                </div>
              )}
            </section>
          </main>
        )}

        {catalog && selected && (
          <PluginDetail
            plugin={selected}
            onBack={() => select(null)}
            current={
              selected.removed
                ? catalog.plugins.find((p) => p.name.toLowerCase() === selected.name.toLowerCase())
                : undefined
            }
            onOpen={select}
            all={catalog.plugins}
          />
        )}
        {catalog && (
          <footer>
            <p>
              <Caption1>
                Data last generated {usDateTime(catalog.generatedAt)}, synced nightly from the Microsoft
                Copilot plugin catalog. An unofficial community reference, not affiliated with or endorsed by Microsoft.
              </Caption1>
            </p>
            <p>
              <Caption1>
                Skill files and logos belong to their publishers and link back to their source. Publishers who want
                content changed or removed can{" "}
                <Link href={`${REPO_URL}/issues/new`} target="_blank" rel="noopener noreferrer">
                  open an issue
                </Link>{" "}
                or email <Link href="mailto:troy@troystaylor.com">troy@troystaylor.com</Link>.{" "}
                <Link href={REPO_URL} target="_blank" rel="noopener noreferrer">
                  Source on GitHub
                </Link>
                . <Link href="/developers/">For developers</Link>. <Link href={CHANGELOG_PATH}>Changelog</Link>. <Link href="/feed.xml">Changes feed</Link>. <Link href={WIQD_URL} target="_blank" rel="noopener noreferrer">Build your own with Work IQ Dev Tools</Link>. This site uses no cookies and counts visits anonymously. <Link href="/privacy/">Privacy</Link>
              </Caption1>
            </p>
          </footer>
        )}
      </div>
    </>
  );
}

/**
 * One plugin in a list. The name is a real link (so it can be reached and opened from the keyboard, and opened in a new
 * tab), and its ::after stretches over the whole card so the whole card can be clicked.
 */
function PluginCard({ plugin, subtitle, showCategory = false, onOpen }: { plugin: Plugin; subtitle: string; showCategory?: boolean; onOpen: () => void }) {
  return (
    <Card appearance="outline" className="plugin-card">
      <CardHeader
        image={<PluginIcon plugin={plugin} size={28} />}
        header={
          <Link
            className="card-link"
            href={`/plugins/${encodeURIComponent(slugOf(plugin))}/`}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              onOpen();
            }}
          >
            <Text weight="semibold">{plugin.name}</Text>
          </Link>
        }
        description={<Caption1>{subtitle}</Caption1>}
      />
      <Body1 className="desc">{plugin.shortDescription}</Body1>
      {showCategory && (
        <Caption1 className="cat">
          {plugin.tags[0] ?? PUBLISHER_LABELS[plugin.publisherType]} · {PUBLISHER_LABELS[plugin.publisherType]}
        </Caption1>
      )}
    </Card>
  );
}

/** The commands that take the downloaded project from here to a plugin shared in a tenant, with Work IQ Dev Tools (WIQD). */
function BuildWithWiqd({ folder }: { folder: string }) {
  const [copied, setCopied] = useState(false);
  const commands = `cd ${folder}
wiqd plugin validate --mode source --env dev
wiqd auth login --interactive
wiqd plugin provision --env dev
wiqd plugin share --env dev --scope users --email you@yourcompany.com`;
  const copy = () => {
    void navigator.clipboard?.writeText(commands).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    });
  };
  return (
    <section className="wiqd" aria-labelledby="wiqd-title">
      <Title3 as="h2" id="wiqd-title">
        Build with Work IQ Dev Tools
      </Title3>
      <Body1 as="p">
        Unzip the project above, then use <Link href={WIQD_URL} target="_blank" rel="noopener noreferrer">WIQD</Link> to check it, provision it to your
        tenant and share it:
      </Body1>
      <pre className="wiqd-commands" aria-label="WIQD commands">
        <code>{commands}</code>
      </pre>
      <div className="wiqd-actions">
        <Button size="small" onClick={copy} aria-live="polite">
          {copied ? "Copied" : "Copy commands"}
        </Button>
        <Caption1>
          New to WIQD?{" "}
          <Link href={`${WIQD_URL}getting-started/installation/`} target="_blank" rel="noopener noreferrer">
            Install it
          </Link>
          , or ask GitHub Copilot CLI to do this for you after <code>copilot plugin install wiqd@awesome-copilot</code>.
        </Caption1>
      </div>
    </section>
  );
}

/** Plugins like this one, and other plugins from the same publisher, as links. */
function RelatedPlugins({ plugin, all, onOpen }: { plugin: Plugin; all: Plugin[]; onOpen: (p: Plugin) => void }) {
  const bySlug = useMemo(() => new Map(all.map((p) => [slugOf(p), p])), [all]);
  const list = (title: string, id: string, slugs: string[] | undefined) => {
    const items = (slugs ?? []).flatMap((s) => bySlug.get(s) ?? []);
    if (items.length === 0) return null;
    return (
      <section aria-labelledby={id} className="related">
        <Title3 as="h2" id={id}>
          {title}
        </Title3>
        <ul className="textlist">
          {items.map((p) => (
            <li key={p.id}>
              <Link
                href={`/plugins/${encodeURIComponent(slugOf(p))}/`}
                onClick={(e) => {
                  e.preventDefault();
                  onOpen(p);
                }}
              >
                <strong>{p.name}</strong>
              </Link>{" "}
              <Caption1>{p.shortDescription}</Caption1>
            </li>
          ))}
        </ul>
      </section>
    );
  };
  return (
    <>
      {list("Related plugins", "related-plugins", plugin.related)}
      {list(`More from ${plugin.publisher}`, "more-publisher", plugin.morePublisher)}
    </>
  );
}

/** A pre-filled GitHub issue form (or an email) for a wrong logo, description, category or anything else on a plugin page. */
function ReportProblem({ plugin }: { plugin: Plugin }) {
  const page = `https://pluginalmanac.com/plugins/${encodeURIComponent(slugOf(plugin))}/`;
  const issue = `${REPO_URL}/issues/new?template=plugin-data.yml&title=${encodeURIComponent(`Plugin data: ${plugin.name}`)}&plugin=${encodeURIComponent(page)}`;
  const mail = `mailto:troy@troystaylor.com?subject=${encodeURIComponent(`Almanac: ${plugin.name}`)}&body=${encodeURIComponent(`About ${page}\n\nWhat is wrong:\n`)}`;
  return (
    <Caption1 as="p" className="report-problem">
      Something wrong with this entry, such as the logo, description or category?{" "}
      <Link href={issue} target="_blank" rel="noopener noreferrer">
        Report it on GitHub
      </Link>{" "}
      or <Link href={mail}>email me</Link>.
    </Caption1>
  );
}

/** The page for one plugin. For a removed plugin, `current` is the catalog entry that now has the same name, if any. */
function PluginDetail({
  plugin,
  onBack,
  current,
  onOpen,
  all,
}: {
  plugin: Plugin;
  onBack: () => void;
  current?: Plugin;
  onOpen: (p: Plugin) => void;
  /** Every live plugin, to look up the related ones by slug. */
  all: Plugin[];
}) {
  const [files, setFiles] = useState<ScaffoldFile[] | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [progress, setProgress] = useState<BuildProgress | null>(null);
  const [attempt, setAttempt] = useState(0);
  const folder = `${slug(plugin.name)}-plugin`;
  const removed = plugin.removed;

  useEffect(() => {
    let cancelled = false;
    setFiles(null);
    setFileError(null);
    setProgress(null);
    // A removed plugin is a record, so there is no project to build for it.
    if (removed) return;
    buildScaffold(plugin, (p) => !cancelled && setProgress(p))
      .then((f) => !cancelled && setFiles(f))
      .catch((e: Error) => !cancelled && setFileError(e.message));
    return () => {
      cancelled = true;
    };
  }, [plugin, removed, attempt]);

  const download = () => {
    if (!files) return;
    track("scaffold_download", { slug: slugOf(plugin), name: plugin.name, publisherType: plugin.publisherType });
    const url = URL.createObjectURL(zipScaffold(files, folder));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${folder}.zip`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className="detail" id="main" tabIndex={-1}>
      <Button appearance="subtle" icon={<ArrowLeft20Regular />} onClick={onBack}>
        All plugins
      </Button>

      <div className="detail-head">
        <PluginIcon plugin={plugin} size={48} />
        <div>
          <Title1 as="h1" tabIndex={-1}>
            {plugin.name}
          </Title1>
          <Body1 as="p" className="meta">
            {plugin.publisher} · {PUBLISHER_LABELS[plugin.publisherType]} · {counts(plugin)}
            {plugin.version && ` · v${plugin.version}`}
            {plugin.updated && ` · Updated ${usDate(plugin.updated)}`}
          </Body1>
        </div>
      </div>
      <Body1 as="p" className="lede">
        {plugin.description}
      </Body1>
      {!removed && (
        <div className="detail-follow">
          <SubscribeDialog key={plugin.id} plugins={all} preselect={plugin.id} trigger={<Button icon={<MailRegular />}>Email me updates</Button>} />
        </div>
      )}
      <div className="badges">
        {plugin.tags.map((t) => (
          <Badge key={t} appearance="tint" shape="rounded" size="large">
            {t}
          </Badge>
        ))}
      </div>
      {plugin.docsUrl && (
        <Body1 as="p">
          <Link href={plugin.docsUrl} target="_blank" rel="noopener noreferrer">
            Setup documentation on Microsoft Learn
          </Link>
        </Body1>
      )}
      {plugin.versionHistory && (
        <section aria-labelledby="version-history">
          <Title3 as="h2" id="version-history">
            Version history
          </Title3>
          <ul className="textlist">
            {plugin.versionHistory.map((v, i) => (
              <li key={v.version}>
                <strong>v{v.version}</strong> · {usDate(v.date)}
                {i === 0 && !removed && " (current)"}
              </li>
            ))}
          </ul>
          <Caption1 as="p">
            Recorded from the catalog since 12/18/2026. A version published and replaced between two nightly syncs isn't listed.
          </Caption1>
        </section>
      )}
      {removed && (
        <MessageBar intent="warning" className="provenance">
          <MessageBarBody>
            <MessageBarTitle>No longer in the catalog</MessageBarTitle>
            This plugin was last seen on {usDate(removed.lastSeen)} and was noticed missing on {usDate(removed.on)}. The page is kept
            as a record that it existed, and shows what the catalog said when it was last seen.
            {current && (
              <>
                {" "}
                A current entry with the same name is{" "}
                <Link
                  href={`/plugins/${encodeURIComponent(slugOf(current))}/`}
                  onClick={(e) => {
                    e.preventDefault();
                    onOpen(current);
                  }}
                >
                  in the catalog
                </Link>
                {current.publisherType === "fcc" &&
                  ". It is an admin-published connector, so you can still add it from the connector gallery in the Microsoft 365 admin center (Copilot > Connectors)"}
                .
              </>
            )}
          </MessageBarBody>
        </MessageBar>
      )}
      {plugin.source === "learn" && (
        <MessageBar intent="info" className="provenance">
          <MessageBarBody>
            <MessageBarTitle>Summarized from Microsoft Learn</MessageBarTitle>
            This entry isn't in the Graph catalog the rest of the Almanac is synced from. It is summarized from the
            documentation linked above, so check that page for the current details.
          </MessageBarBody>
        </MessageBar>
      )}

      {fileError && !removed && (
        <MessageBar intent="error" layout="multiline">
          <MessageBarBody>
            <MessageBarTitle>The project couldn't be built</MessageBarTitle>
            The publisher's skill files may be temporarily unavailable ({fileError}). Everything else on this page still works.{" "}
            <Button size="small" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          </MessageBarBody>
        </MessageBar>
      )}
      {!removed && !files && !fileError && (
        <Spinner
          label={
            progress && progress.total > 0
              ? `Fetching the skill files (${progress.done} of ${progress.total})…`
              : "Building…"
          }
        />
      )}
      {!removed && files && <FileBrowser key={plugin.id} files={files} rootName={folder} onDownload={download} />}
      {!removed && <BuildWithWiqd folder={folder} />}
      <PluginContents plugin={plugin} />
      <RelatedPlugins plugin={plugin} all={all} onOpen={onOpen} />
      <ReportProblem plugin={plugin} />
    </main>
  );
}

function PluginContents({ plugin }: { plugin: Plugin }) {
  const [skillQuery, setSkillQuery] = useState("");
  const q = skillQuery.trim().toLowerCase();
  const skills = plugin.skills.filter((s) => !q || `${s.name} ${s.description}`.toLowerCase().includes(q));
  const withFiles = plugin.skills.filter((s) => s.sourceUrl && s.files?.length);
  const published = withFiles.filter((s) => !s.author).length;
  const community = withFiles.filter((s) => s.author);
  const communityAuthor = community[0]?.author;
  const scripts = scriptsInPlugin(plugin);
  const scriptTotal = scripts.reduce((n, s) => n + s.paths.length, 0);
  const scriptCounts = new Map(scripts.map((s) => [s.skill, s.paths.length]));
  const who = plugin.publisher || "the plugin's publisher";

  return (
    <section className="contents">
      {plugin.connectors.length > 0 && (
        <>
          <Title3 as="h2">MCP servers ({plugin.connectors.length})</Title3>
          <ul className="textlist">
            {plugin.connectors.map((c) => (
              <li key={c.id}>
                <Text weight="semibold">{c.displayName}</Text>
                <Body1 as="p">{c.description}</Body1>
                {c.mcpServerUrl && (
                  <Caption1 as="p" className="meta">
                    <code>{c.mcpServerUrl}</code>
                    {c.authType && ` · ${c.authType}`}
                  </Caption1>
                )}
                {!c.mcpServerUrl && c.mcpUrlPattern && (
                  <Caption1 as="p" className="meta">
                    Endpoint format: <code>{c.mcpUrlPattern}</code>, specific to your organization
                    {c.authType && ` · ${c.authType}`}
                  </Caption1>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {plugin.skills.length > 0 && (
        <>
          <Title3 as="h2">Skills ({plugin.skills.length})</Title3>
          {published > 0 && (
            <MessageBar intent="info" className="provenance">
              <MessageBarBody>
                <MessageBarTitle>Skill instructions come from the publisher</MessageBarTitle>
                The instructions for {published} of {plugin.skills.length} skills were written by {who} and are
                published with the plugin on Microsoft's public skill CDN. They appear in the project exactly
                as published. Copyright remains with the publisher, so check their terms before you reuse them.
                {published < plugin.skills.length && " The other skills use placeholders in the project."}{" "}
                {plugin.termsUrl && (
                  <Link href={plugin.termsUrl} target="_blank" rel="noopener noreferrer">
                    Publisher terms
                  </Link>
                )}
                {plugin.termsUrl && plugin.privacyUrl && " · "}
                {plugin.privacyUrl && (
                  <Link href={plugin.privacyUrl} target="_blank" rel="noopener noreferrer">
                    Privacy policy
                  </Link>
                )}
              </MessageBarBody>
            </MessageBar>
          )}
          {communityAuthor && (
            <MessageBar intent="info" className="provenance">
              <MessageBarBody>
                <MessageBarTitle>Skill instructions written by the community</MessageBarTitle>
                The instructions for {community.length} of {plugin.skills.length} skills were written by{" "}
                {communityAuthor.name}, independently, from the skill names and descriptions that are documented
                publicly. They are not the publisher's own instructions, and the publisher hasn't endorsed them. They
                appear in the project exactly as written and are published under the MIT license in{" "}
                <Link href={communityAuthor.url} target="_blank" rel="noopener noreferrer">
                  the author's repository
                </Link>
                .
              </MessageBarBody>
            </MessageBar>
          )}
          {scripts.length > 0 && (
            <MessageBar intent="warning" className="provenance">
              <MessageBarBody>
                <MessageBarTitle>Some skills include scripts</MessageBarTitle>
                {scriptTotal} script{scriptTotal === 1 ? "" : "s"} in {scripts.length} skill
                {scripts.length === 1 ? "" : "s"}. According to{" "}
                <Link href={SANDBOX_DOC_URL} target="_blank" rel="noopener noreferrer">
                  Microsoft's documentation
                </Link>
                , skill scripts run in a sandbox with these limits:
                <ul className="sandbox-points">
                  {SANDBOX_POINTS.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
                {SCRIPT_REVIEW_NOTE}
                <details className="script-list">
                  <summary>Show the scripts</summary>
                  <ul>
                    {scripts.map(({ skill, paths }) => (
                      <li key={skill.folder}>
                        <strong>{skill.name}</strong>:{" "}
                        {paths.map((path, i) => (
                          <span key={path}>
                            {i > 0 && ", "}
                            <Link href={`${skill.sourceUrl}/files/${path}`} target="_blank" rel="noopener noreferrer">
                              <code>{path}</code>
                            </Link>
                          </span>
                        ))}
                      </li>
                    ))}
                  </ul>
                </details>
              </MessageBarBody>
            </MessageBar>
          )}
          <SearchBox
            className="skill-filter"
            aria-label="Filter skills"
            placeholder="Filter skills"
            value={skillQuery}
            onChange={(_, data) => setSkillQuery(data.value)}
          />
          {skills.length === 0 && <Body1 as="p">No skills match your filter.</Body1>}
          <ul className="textlist">
            {skills.map((s) => (
              <li key={s.folder}>
                <Text weight="semibold">{s.name}</Text>
                <Body1 as="p">{s.description}</Body1>
                {s.sourceUrl && s.files?.length ? (
                  <Caption1 as="p" className="meta">
                    {s.author ? `Community-written by ${s.author.name}` : `${s.files.length} published file${s.files.length === 1 ? "" : "s"}`}
                    {scriptCounts.get(s) ? ` · ${scriptCounts.get(s)} script${scriptCounts.get(s) === 1 ? "" : "s"}` : ""} ·{" "}
                    <Link href={`${s.sourceUrl}/files/SKILL.md`} target="_blank" rel="noopener noreferrer">
                      View source
                    </Link>
                  </Caption1>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
