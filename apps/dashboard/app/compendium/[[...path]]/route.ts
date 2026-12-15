// Serves the active WoSB Wiki release. On the public wiki hosts the proxy maps every
// path here, so the Compendium lives at the site root; elsewhere it is under /compendium/.
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { CHROME_CSS, activeRelease, allowOwnFrame, decorate, isPrivateFile, moveFor, safeJoin, typeFor } from "@/lib/compendium";
import { isPublicWikiHost, requestHost } from "@/lib/publicHost";
import { WIKI_SITE } from "@/lib/wikiPages";
import { publicSettings } from "@/lib/publicApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The wiki's machine-translated pages are made by the original site, so those links go there. */
const LANGUAGES = new Set(["zh", "hi", "es", "ar", "fr", "bn", "pt", "ru", "id", "ur", "de", "ja", "tr", "ko"]);
/** 3D models load only inside the wiki's own pages, as on the original site. */
function fromOwnPages(req: Request) {
  const site = req.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  try {
    return new URL(req.headers.get("referer") ?? "").hostname.toLowerCase() === requestHost(req.headers);
  } catch {
    return false;
  }
}

async function serve(req: Request, parts: string[], head: boolean) {
  const home = isPublicWikiHost(req.headers) ? "/" : "/compendium/";
  if (parts.length === 1 && parts[0] === "compendium-chrome.css")
    return new Response(head ? null : CHROME_CSS, { headers: { "content-type": "text/css; charset=utf-8", "cache-control": "public, max-age=3600" } });
  const active = await activeRelease();
  if (!active) return Response.redirect(new URL("/wiki", req.url), 302);
  if (LANGUAGES.has(parts[0])) return Response.redirect(`${WIKI_SITE}/${parts.map(encodeURIComponent).join("/")}`, 302);
  if (parts[0] === "pack" && !fromOwnPages(req)) return new Response("The 3D model pack only loads inside the wiki itself.", { status: 403, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } });
  const moved = await moveFor(active, parts.join("/"));
  if (moved) return new Response(null, { status: 301, headers: { location: home + moved } });
  let file = isPrivateFile(parts) ? null : safeJoin(active.directory, parts.length ? parts : ["index.html"]);
  if (!file) return new Response("Not found", { status: 404 });
  let info = await stat(/*turbopackIgnore: true*/ file).catch(() => null);
  let wasDirectory = false;
  if (info?.isDirectory()) {
    wasDirectory = true;
    file = join(file, "index.html");
    info = await stat(/*turbopackIgnore: true*/ file).catch(() => null);
  }
  if (!info?.isFile()) {
    const own = await readFile(/*turbopackIgnore: true*/ join(active.directory, "404.html"), "utf8").catch(() => "");
    if (own) return new Response(head ? null : own.replace(/<base href="\/">/i, `<base href="${home}">`), { status: 404, headers: { "content-type": "text/html; charset=utf-8" } });
    const page = await readFile(/*turbopackIgnore: true*/ join(active.directory, "index.html"), "utf8").catch(() => "");
    let missing = page
      .replace(/<meta name="robots" content="index/i, '<meta name="robots" content="noindex')
      .replace(/<main[\s\S]*?<\/main>/i, () => '<main><h1>Page not found</h1><p>That page isn\'t in the Compendium. Try the search box or the <a href="' + home + '">main page</a>.</p></main>');
    if (!/<meta name="robots" content="noindex/i.test(missing)) {
      missing = missing.includes("</head>")
        ? missing.replace("</head>", () => '<meta name="robots" content="noindex,nofollow"></head>')
        : '<meta name="robots" content="noindex,nofollow">' + missing;
    }
    return new Response(head ? null : decorate(missing, publicSettings(), home), { status: 404, headers: { "content-type": "text/html; charset=utf-8" } });
  }
  const type = typeFor(file);
  const etag = `"${active.release}-${info.size}-${Math.floor(info.mtimeMs)}-${home === "/" ? "r" : "c"}"`;
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: { etag, vary: "Host, X-Forwarded-Host" } });
  const headers: Record<string, string> = {
    "content-type": type,
    etag,
    vary: "Host, X-Forwarded-Host",
    "x-content-type-options": "nosniff",
    "cache-control": parts[0] === "pack" ? "private, max-age=86400" : type.startsWith("text/html") ? "public, max-age=60" : "public, max-age=3600",
    ...(type.startsWith("text/html") ? { "content-security-policy": "frame-ancestors 'self'" } : {}),
  };
  if (head) return new Response(null, { headers: type.startsWith("text/html") || parts.join("/") === "assets/site.js" ? headers : { ...headers, "content-length": String(info.size) } });
  if (type.startsWith("text/html")) {
    const rel = file.slice(active.directory.length + 1).split(/[\\/]/);
    const dirHref = home + rel.slice(0, -1).map(encodeURIComponent).join("/") + (rel.length > 1 ? "/" : "");
    const base = home === "/" ? (wasDirectory && parts.length > 0 ? dirHref : "") : dirHref;
    const reqUrl = new URL(req.url);
    const publicPath = home === "/" ? reqUrl.pathname.replace(/^\/compendium(?=\/|$)/, "") || "/" : reqUrl.pathname;
    const publicUrl = `${reqUrl.origin}${publicPath}${reqUrl.search}`;
    const html = decorate(await readFile(/*turbopackIgnore: true*/ file, "utf8"), publicSettings(), home, publicUrl, base);
    // The language menu needs the original site's root paths, so it is left out where the wiki lives in a folder.
    return new Response(home === "/" ? html : html.replace(/<div id="langs"[^>]*><\/div>/, ""), { headers });
  }
  if (parts.join("/") === "assets/site.js") return new Response(allowOwnFrame(await readFile(/*turbopackIgnore: true*/ file, "utf8")), { headers });
  return new Response(new Uint8Array(await readFile(/*turbopackIgnore: true*/ file)), { headers });
}

type Ctx = { params: Promise<{ path?: string[] }> };
export async function GET(req: Request, ctx: Ctx) {
  return serve(req, (await ctx.params).path ?? [], false);
}
export async function HEAD(req: Request, ctx: Ctx) {
  return serve(req, (await ctx.params).path ?? [], true);
}
