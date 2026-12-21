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

/** The visitor's address as a short hash, so request counts can be kept without storing addresses. */
function visitorKey(request) {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const ip = forwarded.split(",")[0].trim().replace(/:\d+$/, "") || "unknown";
  return store.sha256(ip).slice(0, 16);
}

module.exports = { cors, json, redirect, html, visitorKey };
