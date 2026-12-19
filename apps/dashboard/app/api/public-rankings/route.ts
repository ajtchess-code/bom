import { configuredPublicHosts, requestHost } from "../../../lib/publicHost";
import { createHash } from "node:crypto";

const endpoint = (process.env.INTERNAL_API_URL ?? "http://127.0.0.1:4100") + "/v1/public-rankings";
const headers = { "x-internal-token": process.env.INTERNAL_API_TOKEN ?? "", "Content-Type": "application/json" };
const deny = (status: number) => Response.json({ ok: false }, { status });
const buckets = new Map<string, number[]>();
export async function GET(req: Request) {
  const region = new URL(req.url).searchParams.get("region");
  if (!region || !["NA", "EU", "AS"].includes(region)) return deny(400);
  const r = await fetch(endpoint + "?region=" + region, { headers, cache: "no-store" });
  if (!r.ok) return deny(503);
  return Response.json(await r.json(), { headers: { "Cache-Control": "private, no-store" } });
}
export async function POST(req: Request) {
  const host = requestHost(req.headers);
  if (!configuredPublicHosts().rootHosts.includes(host) || req.headers.get("origin") !== "https://" + host) return deny(403);
  const length = Number(req.headers.get("content-length"));
  if (
    !Number.isSafeInteger(length) ||
    length <= 0 ||
    length > 12 * 1024 * 1024 ||
    req.headers.get("content-type") !== "application/json"
  )
    return deny(413);
  const now = Date.now();
  const key = createHash("sha256")
    .update(req.headers.get("cf-connecting-ip") ?? req.headers.get("x-real-ip") ?? "shared")
    .digest("hex");
  for (const [k, list] of buckets) if (list[list.length - 1] < now - 600000) buckets.delete(k);
  const times = (buckets.get(key) ?? []).filter((t) => t > now - 600000);
  if (times.length >= 5 || buckets.size > 5000) return deny(429);
  buckets.set(key, [...times, now]);
  const body = await req.text();
  if (Buffer.byteLength(body) > 12 * 1024 * 1024) return deny(413);
  const r = await fetch(endpoint, { method: "POST", headers, body, cache: "no-store" });
  return r.status === 202
    ? Response.json({ ok: true }, { status: 202 })
    : deny([400, 413, 409, 429].includes(r.status) ? r.status : 503);
}
