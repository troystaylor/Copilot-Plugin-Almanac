// Answers IndexNow submissions: { status } in the fixture sets the response code (default 200).
export default async function handle(req, fx) {
  if (req.url === "https://api.indexnow.org/indexnow") return { status: fx.status ?? 200, body: fx.status && fx.status >= 400 ? "refused" : "" };
  return undefined;
}
