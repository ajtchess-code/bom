import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { CHUNK, file, getClip, online, range, requestBytes } from "./replay";

const base = { "Accept-Ranges": "bytes", "Content-Type": "video/mp4", "X-Content-Type-Options": "nosniff" };
/** Serves one clip to a video player: from the player's PC piece by piece, or the preview kept here. */
export async function serve(req: Request, id: string, kind: "video" | "preview", head = false) {
  const clip = await getClip(id);
  if (!clip) return new Response("This clip was removed.", { status: 404 });
  if (kind === "preview" && clip.preview) {
    const whole = !req.headers.get("range"), part = range(req.headers.get("range"), clip.preview, clip.preview);
    if (!part) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${clip.preview}` } });
    const headers = { ...base, "Cache-Control": "public, max-age=86400", "Content-Length": String(part.end - part.start + 1),
      ...(whole ? {} : { "Content-Range": `bytes ${part.start}-${part.end}/${clip.preview}` }) };
    const body = head ? null : (Readable.toWeb(createReadStream(file(id, "mp4"), part)) as ReadableStream);
    return new Response(body, { status: whole ? 200 : 206, headers });
  }
  // A fresh preview plays from the PC while it is still being uploaded.
  const size = kind === "preview" ? clip.ready : clip.bytes;
  if (!online(clip.device) || !size)
    return new Response("The player's PC is offline.", { status: 503, headers: { "Retry-After": "60", "Cache-Control": "no-store" } });
  const headers = { ...base, "Cache-Control": "private, max-age=3600" };
  if (head) return new Response(null, { headers: { ...headers, "Content-Length": String(size) } });
  const asked = req.headers.get("range");
  if (asked) {
    const part = range(asked, size, CHUNK);
    if (!part) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    const body = await requestBytes(clip, kind, part.start, part.end - part.start + 1, req.signal);
    if (!body) return new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
    return new Response(body as BodyInit, { status: 206, headers: { ...headers, "Content-Length": String(body.length),
      "Content-Range": `bytes ${part.start}-${part.start + body.length - 1}/${size}` } });
  }
  // A plain download: ask for the next piece only when the last one has been taken.
  let at = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (at >= size) return controller.close();
      const body = await requestBytes(clip, kind, at, Math.min(CHUNK, size - at), req.signal);
      if (!body) return controller.error(Error("The player's PC went offline."));
      at += body.length;
      controller.enqueue(body);
    },
  }, { highWaterMark: 1 });
  return new Response(stream, { headers: { ...headers, "Content-Length": String(size),
    ...(kind === "video" ? { "Content-Disposition": `attachment; filename="misfit-replay-${id.slice(0, 6)}.mp4"` } : {}) } });
}
