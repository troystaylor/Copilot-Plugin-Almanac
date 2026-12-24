const config = require("./config");
const { json, redirect, html } = require("./http");

const EMAIL_LIKE = /[^\s@<>"'()]+@[^\s@<>"'()]+\.[^\s@<>"'()]{2,}/g;

/** One line saying what went wrong: the error's type and code, then its message with newlines and any email address removed. */
function describe(err) {
  const name = err?.name && err.name !== "Error" ? err.name : "";
  const code = err?.code ?? err?.statusCode ?? err?.status ?? "";
  const message = String(err?.message ?? err ?? "unknown error").replace(EMAIL_LIKE, "<email>").replace(/\s+/g, " ").trim().slice(0, 300);
  return [[name, code].filter(Boolean).join(" "), message].filter(Boolean).join(": ");
}

const SORRY = () => `Something went wrong on our side, so that didn't go through. Please try again in a few minutes, or email ${config.contactEmail()} and I'll sort it out.`;

/**
 * Wraps an HTTP handler so an unexpected failure is logged once, as an error that names what was being done and why it
 * failed, and the visitor gets a plain answer instead of the runtime's blank 500. `what` finishes the sentence
 * "<what> failed". `reply` builds the response; the default is a JSON error for the signup form.
 */
function guarded(what, handler, reply = () => json(500, { ok: false, message: SORRY() })) {
  return async (request, context) => {
    try {
      return await handler(request, context);
    } catch (err) {
      context.error(`${what} failed. ${describe(err)}`);
      return reply(err);
    }
  };
}

/** For pages opened from an email link: a failure sends the visitor to the page that explains the link did not work. */
const guardedLink = (what, handler) => guarded(what, handler, () => redirect("/subscription-problem/"));

/** For the unsubscribe page, which the visitor sees as a page, not data. */
const guardedPage = (what, handler) =>
  guarded(what, handler, () => html(500, `<p>We couldn't do that just now. ${SORRY()}</p>`));

/** For owner-only endpoints: the owner is told what failed. */
const guardedOps = (what, handler) => guarded(what, handler, (err) => ({ status: 500, jsonBody: { error: `${what} failed. ${describe(err)}` } }));

/** For timers: logs the failure with context, then lets it propagate so the host records the run as failed. */
function guardedTimer(what, handler) {
  return async (timer, context) => {
    try {
      return await handler(timer, context);
    } catch (err) {
      context.error(`${what} failed. ${describe(err)}`);
      throw err;
    }
  };
}

module.exports = { describe, guarded, guardedLink, guardedPage, guardedOps, guardedTimer };
