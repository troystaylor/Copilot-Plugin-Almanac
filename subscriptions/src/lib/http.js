const config = require("./config");
const store = require("./store");

const cors = () => ({
  "Access-Control-Allow-Origin": config.allowedOrigin(),
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  Vary: "Origin",
});

const json = (status, body) => ({ status, jsonBody: body, headers: { ...cors(), "Cache-Control": "no-store" } });

/** Sends the visitor to a page on the site. */
const redirect = (path) => ({ status: 302, headers: { Location: `${config.site()}${path}`, "Cache-Control": "no-store" } });

const html = (status, body) => ({
  status,
  headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Copilot Plugin Almanac</title></head><body style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:48px auto;padding:0 16px;color:#201f1e">${body}</body></html>`,
});

const PRIVATE_ADDRESS = /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/i;

/** An X-Forwarded-For entry without its port: "1.2.3.4:5" and "[2001:db8::1]:5" lose it, a bare IPv6 address is left alone. */
function withoutPort(entry) {
  const value = entry.trim();
  const bracketed = /^\[([^\]]*)\]/.exec(value);
  if (bracketed) return bracketed[1];
  return value.split(":").length === 2 ? value.split(":")[0] : value;
}

/**
 * The visitor's address as a short hash, so request counts can be kept without storing addresses. Callers can put
 * anything at the start of X-Forwarded-For; the platform appends the address it saw at the end, so that is the one
 * used, skipping any private hops inside the platform.
 */
function visitorKey(request) {
  const hops = (request.headers.get("x-forwarded-for") ?? "").split(",").map(withoutPort).filter(Boolean);
  const ip = hops.findLast((h) => !PRIVATE_ADDRESS.test(h)) ?? hops.at(-1) ?? "unknown";
  return store.sha256(ip).slice(0, 16);
}

const escapeHtml = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const BUTTON = "background:#0f6cbd;color:#fff;border:0;padding:10px 18px;border-radius:4px;font-size:15px;cursor:pointer";

module.exports = { cors, json, redirect, html, visitorKey, escapeHtml, BUTTON };
