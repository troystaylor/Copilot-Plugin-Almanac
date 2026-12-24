import { useState, type ReactElement } from "react";
import {
  Body1,
  Button,
  Caption1,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  DialogTrigger,
  Input,
  Link,
  Radio,
  RadioGroup,
  Spinner,
} from "@fluentui/react-components";
import { MailRegular } from "@fluentui/react-icons";
import { SUBSCRIBE_ENABLED, SUBSCRIBE_URL } from "./config";
import type { Plugin } from "./types";

type State = "idle" | "busy" | "done" | "error";
type Choice = Pick<Plugin, "id" | "name" | "publisher">;

// Identifies the wording below, and is stored with each signup so there is a record of what the person agreed to.
// Change it whenever the wording changes.
const CONSENT_VERSION = "weekly-digest-2026-12-24";

// The server takes up to this many.
const MAX_PICKS = 50;
const MAX_MATCHES = 8;

/**
 * Weekly-digest signup. The server sends a confirmation email, and nothing is sent until it is confirmed.
 * With `plugins`, the reader can ask for only the ones they choose; `preselect` starts with that one chosen.
 */
export function SubscribeDialog({ plugins = [], preselect, trigger }: { plugins?: Choice[]; preselect?: string; trigger?: ReactElement }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  // A hidden field people never see. Bots that fill in every field give themselves away.
  const [website, setWebsite] = useState("");
  const [state, setState] = useState<State>("idle");
  const [message, setMessage] = useState("");
  const [onlyPicked, setOnlyPicked] = useState(false);
  const [picks, setPicks] = useState<string[]>([]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (onlyPicked && picks.length === 0) {
      setMessage("Choose at least one plugin, or select Everything that changed.");
      setState("error");
      return;
    }
    setState("busy");
    try {
      const r = await fetch(SUBSCRIBE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, website, consent: CONSENT_VERSION, ...(onlyPicked && { plugins: picks }) }),
      });
      const body = (await r.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      setMessage(body.message ?? (r.ok ? "Check your email to confirm." : "Something went wrong on our side, so that didn't go through. Please try again in a few minutes."));
      setState(r.ok ? "done" : "error");
    } catch {
      setMessage("Couldn't reach the signup service. Check your connection and try again.");
      setState("error");
    }
  }

  if (!SUBSCRIBE_ENABLED) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(_, data) => {
        setOpen(data.open);
        if (data.open && preselect) {
          setOnlyPicked(true);
          setPicks((ids) => (ids.includes(preselect) ? ids : [preselect, ...ids].slice(0, MAX_PICKS)));
        }
        if (!data.open && state !== "busy") {
          setState("idle");
          setMessage("");
        }
      }}
    >
      <DialogTrigger disableButtonEnhancement>
        {trigger ?? (
          <Button appearance="primary" icon={<MailRegular />} aria-label="Weekly digest">
            <span className="btn-label">Weekly digest</span>
          </Button>
        )}
      </DialogTrigger>
      <DialogSurface aria-describedby="subscribe-desc">
        <form onSubmit={submit} className="subscribe-form">
          <DialogBody>
            <DialogTitle>Get the weekly digest</DialogTitle>
            <DialogContent>
              {state === "done" ? (
                <Body1 as="p" role="status" id="subscribe-desc">
                  {message}
                </Body1>
              ) : (
                <>
                  <Body1 as="p" id="subscribe-desc">
                    New and updated plugins, in your inbox every Sunday. Unsubscribe any time.
                  </Body1>
                  <Input
                    type="email"
                    required
                    autoComplete="email"
                    aria-label="Email address"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(_, data) => setEmail(data.value)}
                    disabled={state === "busy"}
                    className="subscribe-input"
                  />
                  <input
                    type="text"
                    name="website"
                    tabIndex={-1}
                    autoComplete="off"
                    aria-hidden="true"
                    className="subscribe-trap"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                  />
                  {plugins.length > 0 && (
                    <>
                      <RadioGroup
                        aria-label="What the email covers"
                        value={onlyPicked ? "picked" : "all"}
                        onChange={(_, data) => setOnlyPicked(data.value === "picked")}
                        disabled={state === "busy"}
                      >
                        <Radio value="all" label="Everything that changed" />
                        <Radio value="picked" label="Only plugins I choose, plus every brand-new one" />
                      </RadioGroup>
                      {onlyPicked && <PluginPicker plugins={plugins} picks={picks} onChange={setPicks} disabled={state === "busy"} />}
                    </>
                  )}
                  <Caption1 as="p" className="subscribe-consent">
                    By selecting Subscribe, you agree to receive a weekly email from Troy Taylor, who runs this site, at
                    this address. If you choose plugins, your choice is stored with your address. We will email you a
                    link to confirm, and nothing is sent until you confirm. Every email has an unsubscribe link, and you
                    can have your address erased. Details are in the{" "}
                    <Link href="/privacy/" target="_blank" rel="noopener noreferrer">
                      privacy notice
                    </Link>
                    .
                  </Caption1>
                  {state === "error" && (
                    <Body1 as="p" role="alert" className="subscribe-error">
                      {message}
                    </Body1>
                  )}
                </>
              )}
            </DialogContent>
            <DialogActions>
              <DialogTrigger disableButtonEnhancement>
                <Button appearance="secondary">{state === "done" ? "Close" : "Cancel"}</Button>
              </DialogTrigger>
              {state !== "done" && (
                <Button
                  appearance="primary"
                  type="submit"
                  disabled={state === "busy"}
                  icon={state === "busy" ? <Spinner size="tiny" /> : undefined}
                >
                  Subscribe
                </Button>
              )}
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

/** Search the catalog and tick plugins. The ticked ones stay listed; the catalog is too big to show in full. */
function PluginPicker({ plugins, picks, onChange, disabled }: { plugins: Choice[]; picks: string[]; onChange: (ids: string[]) => void; disabled: boolean }) {
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const chosen = picks.flatMap((id) => plugins.find((p) => p.id === id) ?? []);
  const unpicked = term ? plugins.filter((p) => !picks.includes(p.id)) : [];
  const byName = unpicked.filter((p) => p.name.toLowerCase().includes(term));
  const matches = [...byName, ...unpicked.filter((p) => !byName.includes(p) && p.publisher.toLowerCase().includes(term))];
  const full = picks.length >= MAX_PICKS;

  return (
    <div className="subscribe-picker">
      <Input
        type="search"
        aria-label="Search plugins"
        placeholder="Search plugins by name or publisher"
        value={search}
        onChange={(_, data) => setSearch(data.value)}
        // Enter in a search box shouldn't send the signup form.
        onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
        disabled={disabled}
        className="subscribe-input"
      />
      <div role="group" aria-label="Plugins" className="subscribe-picks">
        {[...chosen, ...matches.slice(0, MAX_MATCHES)].map((p) => (
          <Checkbox
            key={p.id}
            label={`${p.name} (${p.publisher})`}
            checked={picks.includes(p.id)}
            disabled={disabled || (full && !picks.includes(p.id))}
            onChange={(_, data) => onChange(data.checked ? [...picks, p.id] : picks.filter((id) => id !== p.id))}
          />
        ))}
      </div>
      <Caption1 as="p" aria-live="polite">
        {picks.length} chosen
        {full ? `, which is the most you can choose` : ""}
        {term && matches.length === 0 ? ". No other plugins match." : ""}
        {matches.length > MAX_MATCHES ? `. Showing ${MAX_MATCHES} of ${matches.length} matches, so type more to narrow them.` : ""}
      </Caption1>
    </div>
  );
}
