const test = require("node:test");
const assert = require("node:assert/strict");
const { describe, guarded, guardedLink, guardedPage, guardedOps, guardedTimer } = require("../src/lib/guard");

const ctx = () => {
  const error = [];
  return { error: (m) => error.push(m), messages: error };
};
const boom = (message, extra = {}) => Object.assign(new Error(message), extra);

test("describe gives the error's type, code and message on one line, with email addresses removed", () => {
  assert.equal(describe(boom("plain")), "plain");
  assert.equal(describe(boom("Table down", { name: "RestError", statusCode: 503 })), "RestError 503: Table down");
  assert.equal(describe(boom("could not send to jane.doe@example.com\nretry later")), "could not send to <email> retry later");
  assert.equal(describe("just a string"), "just a string");
  assert.equal(describe(undefined), "unknown error");
  assert.ok(describe(boom("x".repeat(1000))).length <= 300);
});

test("a handler that works is untouched", async () => {
  const c = ctx();
  const res = await guarded("Signup", async () => ({ status: 200 }))({}, c);
  assert.deepEqual(res, { status: 200 });
  assert.equal(c.messages.length, 0);
});

test("a failing JSON handler is logged once with what failed and why, and answers a plain 500 with the contact address", async () => {
  const c = ctx();
  const res = await guarded("Signup", async () => { throw boom("Email send failed: 500"); })({}, c);
  assert.deepEqual(c.messages, ["Signup failed. Email send failed: 500"]);
  assert.equal(res.status, 500);
  assert.equal(res.jsonBody.ok, false);
  assert.match(res.jsonBody.message, /Something went wrong on our side.*troy@troystaylor\.com/);
});

test("a failing email link sends the visitor to the page that explains it", async () => {
  const c = ctx();
  const res = await guardedLink("Confirming a subscription", async () => { throw boom("table unreachable"); })({}, c);
  assert.equal(res.status, 302);
  assert.match(res.headers.Location, /\/subscription-problem\/$/);
  assert.match(c.messages[0], /^Confirming a subscription failed\. table unreachable/);
});

test("a failing page answers an HTML 500 that says what to do", async () => {
  const res = await guardedPage("Unsubscribing", async () => { throw boom("x"); })({}, ctx());
  assert.equal(res.status, 500);
  assert.match(res.body, /try again in a few minutes/);
});

test("a failing owner endpoint tells the owner the cause", async () => {
  const res = await guardedOps("Sending the weekly digest", async () => { throw boom("ACS refused", { statusCode: 403 }); })({}, ctx());
  assert.equal(res.status, 500);
  assert.equal(res.jsonBody.error, "Sending the weekly digest failed. 403: ACS refused");
});

test("a failing timer is logged with context and still fails, so the host records the run as failed", async () => {
  const c = ctx();
  await assert.rejects(guardedTimer("Daily clean-up", async () => { throw boom("purge failed"); })({}, c), /purge failed/);
  assert.deepEqual(c.messages, ["Daily clean-up failed. purge failed"]);
});
