import { useEffect, useMemo, useState } from "react";
import { Badge, Body1, Button, Caption1, Link, Text, Title1, Title3 } from "@fluentui/react-components";
import { usDate } from "./dates";
import type { Catalog, ChangeLogEntry, Plugin } from "./types";

const DAYS_SHOWN = 7;

// A plugin whose only recorded change is that it was republished, with no change to its version, skills or server.
const republishedOnly = (reasons: string[]) => reasons.length > 0 && reasons.every((r) => r.startsWith("republished"));

/** What changed in the catalog, newest day first, from the log the nightly sync keeps (/archive/changes.json). */
export function Changelog({ catalog, onOpen }: { catalog: Catalog; onOpen: (p: Plugin) => void }) {
  const [log, setLog] = useState<ChangeLogEntry[] | null>(null);
  const [shown, setShown] = useState(DAYS_SHOWN);

  useEffect(() => {
    fetch("/archive/changes.json")
      .then((r) => (r.ok ? (r.json() as Promise<ChangeLogEntry[]>) : []))
      .then((entries) => setLog([...entries].sort((a, b) => b.date.localeCompare(a.date))))
      .catch(() => setLog([]));
  }, []);

  const bySlug = useMemo(
    () => new Map([...catalog.plugins, ...(catalog.removed ?? [])].map((p) => [p.slug ?? p.id, p])),
    [catalog],
  );

  const entries = log ?? [];
  // Days whose only changes were quiet republishes still get a heading, with those plugins listed on one muted line.

  const name = (slug: string, label: string) => {
    const plugin = bySlug.get(slug);
    if (!plugin) return <Text weight="semibold">{label}</Text>;
    return (
      <Link
        href={`/plugins/${encodeURIComponent(slug)}/`}
        onClick={(e) => {
          e.preventDefault();
          onOpen(plugin);
        }}
      >
        <strong>{label}</strong>
      </Link>
    );
  };

  return (
    <section className="changelog" aria-labelledby="changelog-title">
      <Title1 as="h1" id="changelog-title" tabIndex={-1}>
        Changelog
      </Title1>
      <Body1 as="p">
        New, updated and removed plugins, as seen by the nightly sync. Also available as an <Link href="/feed.xml">Atom feed</Link>.
      </Body1>
      {log && log.length === 0 && <Body1 as="p">No changes have been recorded yet.</Body1>}
      {entries.slice(0, shown).map((entry) => {
        const day = { ...entry, updated: entry.updated.filter((p) => !republishedOnly(p.reasons)) };
        const quiet = entry.updated.filter((p) => republishedOnly(p.reasons));
        return (
        <article key={day.date} className="changelog-day">
          <Title3 as="h2">{usDate(day.date)}</Title3>
          {day.added.length > 0 && (
            <>
              <Badge appearance="tint" color="success">
                New ({day.added.length})
              </Badge>
              <ul className="textlist">
                {day.added.map((p) => (
                  <li key={p.slug}>
                    {name(p.slug, p.name)} <Caption1>by {p.publisher}</Caption1>
                    {p.summary && <Body1 as="p">{p.summary}</Body1>}
                  </li>
                ))}
              </ul>
            </>
          )}
          {day.updated.length > 0 && (
            <>
              <Badge appearance="tint" color="informative">
                Updated ({day.updated.length})
              </Badge>
              <ul className="textlist">
                {day.updated.map((p) => (
                  <li key={p.slug}>
                    {name(p.slug, p.name)} <Caption1>{p.reasons.join("; ")}</Caption1>
                  </li>
                ))}
              </ul>
            </>
          )}
          {day.removed.length > 0 && (
            <>
              <Badge appearance="tint" color="danger">
                Removed ({day.removed.length})
              </Badge>
              <ul className="textlist">
                {day.removed.map((p) => (
                  <li key={p.slug}>
                    {name(p.slug, p.name)} <Caption1>by {p.publisher}</Caption1>
                  </li>
                ))}
              </ul>
            </>
          )}
          {quiet.length > 0 && (
            <Caption1 as="p" className="changelog-quiet">
              Also republished with no visible change ({quiet.length}):{" "}
              {quiet.map((p, i) => (
                <span key={p.slug}>
                  {i > 0 && ", "}
                  {name(p.slug, p.name)}
                </span>
              ))}
            </Caption1>
          )}
        </article>
        );
      })}
      {entries.length > shown && (
        <div className="showmore">
          <Button onClick={() => setShown(shown + DAYS_SHOWN)}>Show earlier days ({entries.length - shown} more)</Button>
        </div>
      )}
    </section>
  );
}
