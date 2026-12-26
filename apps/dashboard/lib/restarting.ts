/** The API is away for a moment, which happens while the bot restarts. */
const headers = { "cache-control": "no-store", "retry-after": "30" };
export const restarting = () =>
  Response.json({ error: "restarting", message: "The bot is restarting. Try again in a minute." }, { status: 503, headers });

/** The same for a page. It stands on its own and looks again by itself. */
export const restartingPage = () =>
  new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="10"><title>Restarting · Band of Misfits</title><style>
:root{color-scheme:light dark;--bg:#fff;--text:#1f2024;--soft:#5c5e66}@media(prefers-color-scheme:dark){:root{--bg:#1e1f22;--text:#f2f3f5;--soft:#b5bac1}}
body{margin:0;min-height:100vh;display:grid;place-content:center;justify-items:center;gap:10px;padding:24px;box-sizing:border-box;text-align:center;background:var(--bg);color:var(--text);font:16px/1.5 system-ui,sans-serif}
img{width:88px;height:88px}h1{margin:0;font-size:22px}p{margin:0;max-width:44ch;color:var(--soft)}</style></head>
<body><img src="/branding/defaults/icon-192.png" alt=""><h1>The dashboard is restarting</h1><p>This takes a minute or two. The page opens by itself when it is ready.</p></body></html>`,
    { status: 503, headers: { ...headers, "content-type": "text/html; charset=utf-8" } },
  );
