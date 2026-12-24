import { Redis } from "ioredis";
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
    return await installerResponse();
  } catch {
    return error(503, "Misfit download unavailable. Please try again later.");
  }
}

async function installerResponse() {
    const installer = await readFile(join(process.cwd(), "downloads", release.file));
    if (installer.length !== release.bytes || createHash("sha256").update(installer).digest("hex") !== release.sha256) {
      return error(503, "The Misfit installer failed verification. Contact Admiralty.");
    }
    return new Response(new Uint8Array(installer), { headers: {
      ...noCache,
      "X-Misfit-SHA256": release.sha256,
      "Content-Type": "application/octet-stream",
      "Content-Disposition": 'attachment; filename="' + release.file + '"',
      "Content-Length": String(installer.length),
      "X-Content-Type-Options": "nosniff",
    } });
}

let redis: Redis | undefined;
// Native clients authenticate independently of the browser's session cookie.
export async function POST(req: Request) {
  const { REDIS_URL, DISCORD_GUILD_ID, INTERNAL_API_TOKEN, INTERNAL_API_URL } = process.env;
  if (!REDIS_URL || !DISCORD_GUILD_ID || !INTERNAL_API_TOKEN) return error(503, "Unavailable");
  const current = req.headers.get("x-misfit-version") ?? "";
  if (!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(current) || req.headers.get("content-length") !== "64") return error(400,"Invalid request");
  const token=await req.text();
  if(!/^[0-9a-f]{64}$/.test(token))return error(400,"Invalid request");
  try {
    const db=redis??=new Redis(REDIS_URL,{maxRetriesPerRequest:1,commandTimeout:3500});
    const prefix="misfit:"+DISCORD_GUILD_ID+":";
    const hash=createHash("sha256").update(token).digest("hex");
    const id=await db.get(prefix+"device:"+hash);
    if(!id||id==="revoked"||await db.get(prefix+"linked:"+id)!==hash)return error(401,"Device unavailable");
    const result=await fetch((INTERNAL_API_URL||"http://127.0.0.1:4100")+"/v1/access",{
      headers:{"x-internal-token":INTERNAL_API_TOKEN,"x-discord-user-id":id},cache:"no-store",signal:AbortSignal.timeout(6000)
    });
    if(!result.ok)return error(403,"Membership required");
    const viewer=await result.json();
    if(!viewer.access||viewer.guestOnly||viewer.pbOnly||viewer.allianceOnly)return error(403,"Membership required");
    const parts=current.split(".").map(Number);
    const changes=release.version.split(".").map((n,i)=>Number(n)-parts[i]);
    if((changes.find(n=>n!==0)??0)<=0)return new Response(null,{status:204,headers:noCache});
    // A check only asks what is new. The file follows when the player accepts.
    if(req.headers.get("x-misfit-check")==="1"){
      const lang=req.headers.get("x-misfit-lang")??"en";
      const notes=(release.notes as Record<string,string>)[lang]??release.notes.en;
      return new Response([release.version,release.bytes,notes].join("\n"),{headers:{...noCache,"Content-Type":"text/plain; charset=utf-8"}});
    }
    return await installerResponse();
  }catch{return error(503,"Update unavailable");}
}
