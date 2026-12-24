import { readFile } from "node:fs/promises";
import { file, getClip } from "@/lib/replay";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const picture = (await getClip(id)) && (await readFile(file(id, "jpg")).catch(() => null));
  if (!picture) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(picture), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400" } });
}
