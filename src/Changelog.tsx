import { useEffect, useMemo, useState } from "react";
import { Badge, Body1, Button, Caption1, Link, Text, Title1, Title3 } from "@fluentui/react-components";
import { usDate } from "./dates";
import type { Catalog, ChangeLogEntry, Plugin } from "./types";

const DAYS_SHOWN = 7;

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

  if (!log || log.length === 0) return null;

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
      <Title1 as="h2" id="changelog-title" className="finder-title">
        Changelog
      </Title1>
      <Body1 as="p">New, updated and removed plugins, as seen by the nightly sync.</Body1>
      {log.slice(0, shown).map((day) => (
        <article key={day.date} className="changelog-day">
          <Title3 as="h3">{usDate(day.date)}</Title3>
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
        </article>
      ))}
      {log.length > shown && (
        <div className="showmore">
          <Button onClick={() => setShown(shown + DAYS_SHOWN)}>Show earlier days ({log.length - shown} more)</Button>
        </div>
      )}
    </section>
  );
}
