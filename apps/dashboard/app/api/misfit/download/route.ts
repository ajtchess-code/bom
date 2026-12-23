import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { internalFetch } from "@/lib/api";
import { getSession } from "@/lib/session";
import { misfitRelease as release } from "@/lib/misfitRelease";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noCache = { "Cache-Control": "private, no-store" };
const error = (status: number, message: string) => new Response(message, { status, headers: noCache });

export async function GET() {
  if (!(await getSession())) return error(401, "Sign in to the member dashboard to download Misfit.");
  try {
    const response = await internalFetch("/v1/access", { signal: AbortSignal.timeout(6000) });
    if (response.status >= 500) return error(503, "Membership check unavailable. Please retry.");
    if (!response.ok) return error(403, "Member access required.");
    const viewer = await response.json();
    if (!viewer.access || viewer.guestOnly || viewer.pbOnly || viewer.allianceOnly) {
      return error(403, "Member access required.");
    }
    const installer = await readFile(join(process.cwd(), "downloads", release.file));
    if (installer.length !== release.bytes || createHash("sha256").update(installer).digest("hex") !== release.sha256) {
      return error(503, "The Misfit installer failed verification. Contact Admiralty.");
    }
    return new Response(new Uint8Array(installer), { headers: {
      ...noCache,
      "Content-Type": "application/octet-stream",
      "Content-Disposition": 'attachment; filename="' + release.file + '"',
      "Content-Length": String(installer.length),
      "X-Content-Type-Options": "nosniff",
    } });
  } catch {
    return error(503, "Misfit download unavailable. Please try again later.");
  }
}
