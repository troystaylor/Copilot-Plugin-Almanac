import { useState } from "react";
import { Body1, Button, Caption1, Input, Link, Spinner, Subtitle2 } from "@fluentui/react-components";
import { SUBSCRIBE_ENABLED, SUBSCRIBE_URL } from "./config";

type State = "idle" | "busy" | "done" | "error";

/** Signup for the weekly digest. The server sends a confirmation email, and nothing is sent until it is confirmed. */
export function SubscribeForm() {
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
        body: JSON.stringify({ email, website }),
      });
      const body = (await r.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      setMessage(body.message ?? (r.ok ? "Check your email to confirm." : "Something went wrong. Please try again."));
      setState(r.ok ? "done" : "error");
    } catch {
      setMessage("Couldn't reach the signup service. Please try again.");
      setState("error");
    }
  }

  if (!SUBSCRIBE_ENABLED) return null;

  return (
    <section className="subscribe" aria-labelledby="subscribe-title">
      <Subtitle2 as="h2" id="subscribe-title">
        Get the weekly digest
      </Subtitle2>
      <Body1 as="p">New and updated plugins, in your inbox every Sunday. Unsubscribe any time.</Body1>
      {state === "done" ? (
        <Body1 as="p" role="status">
          {message}
        </Body1>
      ) : (
        <form onSubmit={submit} className="subscribe-form">
          <Input
            type="email"
            required
            autoComplete="email"
            aria-label="Email address"
            placeholder="you@example.com"
            value={email}
            onChange={(_, data) => setEmail(data.value)}
            disabled={state === "busy"}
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
          <Button
            appearance="primary"
            type="submit"
            disabled={state === "busy"}
            icon={state === "busy" ? <Spinner size="tiny" /> : undefined}
          >
            Subscribe
          </Button>
        </form>
      )}
      {state === "error" && (
        <Body1 as="p" role="alert" className="subscribe-error">
          {message}
        </Body1>
      )}
      <Caption1 as="p">
        We use your address only to send the digest. <Link href="/privacy/">Privacy</Link>
      </Caption1>
    </section>
  );
}
