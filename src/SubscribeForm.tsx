import { useState } from "react";
import {
  Body1,
  Button,
  Caption1,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  DialogTrigger,
  Input,
  Link,
  Spinner,
} from "@fluentui/react-components";
import { MailRegular } from "@fluentui/react-icons";
import { SUBSCRIBE_ENABLED, SUBSCRIBE_URL } from "./config";

type State = "idle" | "busy" | "done" | "error";

// Identifies the wording below, and is stored with each signup so there is a record of what the person agreed to.
// Change it whenever the wording changes.
const CONSENT_VERSION = "weekly-digest-2026-12-21";

/**
 * Weekly-digest signup, opened from a button in the top bar. The server sends a confirmation email, and nothing is
 * sent until it is confirmed.
 */
export function SubscribeDialog() {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  // A hidden field people never see. Bots that fill in every field give themselves away.
  const [website, setWebsite] = useState("");
  const [state, setState] = useState<State>("idle");
  const [message, setMessage] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState("busy");
    try {
      const r = await fetch(SUBSCRIBE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, website, consent: CONSENT_VERSION }),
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
        if (!data.open && state !== "busy") {
          setState("idle");
          setMessage("");
        }
      }}
    >
      <DialogTrigger disableButtonEnhancement>
        <Button appearance="primary" icon={<MailRegular />} aria-label="Weekly digest">
          <span className="btn-label">Weekly digest</span>
        </Button>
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
                  <Caption1 as="p" className="subscribe-consent">
                    By selecting Subscribe, you agree to receive a weekly email from Troy Taylor, who runs this site, at
                    this address. We will email you a link to confirm, and nothing is sent until you click it. Every
                    email has an unsubscribe link, and you can have your address erased. Details are in the{" "}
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
