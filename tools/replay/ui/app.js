const { core, event } = window.__TAURI__;
const $ = (id) => document.getElementById(id);
let v, sure = "", copied = "", drawn = "";
const size = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + " GB" : Math.round(n / 1e6) + " MB");
const time = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const act = (what, id = "") => core.invoke("act", { what, id }).catch((e) => alert(e)).then(draw);
const set = (values) => core.invoke("change", { values }).catch((e) => alert(e)).then(draw);
// Small steps for small disks, large steps for large ones: 5 GB to 1 TB on one slider.
const toGb = (p) => { const g = 5 * Math.pow(200, p / 100); const step = g < 50 ? 5 : g < 200 ? 10 : 50; return Math.max(5, Math.round(g / step) * step); };
const toSlider = (g) => Math.round((Math.log(g / 5) / Math.log(200)) * 100);
const show = (el, value) => { if (document.activeElement !== el || el.type === "checkbox") el.type === "checkbox" ? (el.checked = value) : (el.value = value); };

async function draw() {
  const next = await core.invoke("view").catch(() => null);
  if (!next) return;
  v = next;
  const { status: s, settings: set } = v, before = language;
  pick(set.language);
  look(set.theme);
  if (before !== language || !drawn) words();
  const problem = s.game && s.error && !(s.recording && s.buffered > 0);
  const state = set.paused ? "paused" : problem ? "problem" : s.recording ? (s.buffered > 0 ? "recording" : "starting") : s.error === "missing-recorder" ? "problem" : "waiting";
  $("state").textContent = t(state);
  $("dot").className = "dot " + (state === "recording" ? "on" : state === "paused" ? "" : "wait");
  $("detail").textContent = state === "recording" ? t("recordingHint", time(s.buffered)) : state === "problem" ? (s.error === "missing-recorder" ? t("missing") : s.error) : state === "starting" ? "" : t(state + "Hint");
  $("save").textContent = s.saving ? t("saving") : t("save", set.minutes);
  $("save").disabled = s.saving || !(s.buffered > 0);
  $("pause").textContent = t(set.paused ? "resume" : "pause");
  $("update").hidden = !s.newest;
  if (s.newest) {
    const busy = s.updating !== null;
    $("newest").textContent = t("update", s.newest.version);
    $("notes").textContent = s.newest.notes;
    $("install").textContent = busy ? t("updating", s.updating) : t("install");
    $("install").disabled = busy;
  }

  const keys = v.learning ? v.seen : v.keys;
  const markup = keys.map((k) => { const el = document.createElement("kbd"); el.textContent = k; return el; });
  $("keys").replaceChildren(...markup);
  $("learn").textContent = t(v.learning ? "cancel" : "change");
  const chatty = keys.length === 1 && (/^.$/u.test(keys[0]) || keys[0] === "Space");
  $("keyhint").textContent = v.learning ? t("press") : chatty ? t("typing") : v.wayland ? t("wayland") : t("hotkeyHint");

  const offline = s.connected === null;
  $("connect").hidden = !set.share || s.connected === true;
  $("connect").classList.toggle("bad", offline);
  $("connecthint").textContent = s.code ? t("approve", s.code) : offline ? t("offline") : t("connectHint");

  const key = JSON.stringify([v.clips, s.uploads, language, sure, copied]);
  if (key !== drawn) { drawn = key; clips(); }
  for (const id of ["minutes", "quality", "theme", "share", "post", "accent", "startWithComputer", "game"]) show($(id), set[id]);
  if (document.activeElement !== $("limitGb") || !$("limitGb").dataset.moving) $("limitGb").value = toSlider(set.limitGb);
  $("post").disabled = !set.share;
  $("language").value = language;
  outputs();
  $("used").textContent = t("limitHint", size(v.used));
  $("path").textContent = $("path").title = set.folder;
  $("about").textContent = `Misfit Replay ${v.version}` + (s.connected ? " · " + t("connected", s.name) : "") + (s.encoder && s.recording ? " · " + s.encoder : "");
}
function outputs() {
  $("minutes").nextElementSibling.textContent = t("minutes", $("minutes").value);
  $("limitGb").nextElementSibling.textContent = toGb($("limitGb").value) + " GB";
}
function clips() {
  const focused = document.activeElement?.dataset?.key;
  $("none").hidden = v.clips.length > 0;
  $("clips").replaceChildren(...v.clips.map((c) => {
    const li = document.createElement("li");
    const button = (name, label, className, run) => {
      const b = document.createElement("button");
      b.className = className; b.dataset.key = c.id + name; b.textContent = label; b.onclick = run;
      li.append(b);
      return b;
    };
    const small = document.createElement("small"), up = (v.status.uploads || []).find((u) => u.id === c.id);
    const site = up?.until ? t("uploaded", Math.max(1, Math.round((up.until - v.now) / 3600000))) : up?.waiting ? t("uploading", up.percent) : "";
    small.textContent = `${new Date(c.created).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" })} · ${time(c.seconds)} · ${size(c.bytes)}${site && " · " + site}`;
    button("play", c.title.split(",")[0], "name", () => act("play", c.id)).append(small);
    if (c.url) button("copy", t(copied === c.id ? "copied" : "copy"), c === v.clips[0] && copied !== c.id ? "main" : "", async () => { copied = c.id; await act("copy", c.id); setTimeout(() => { copied = ""; void draw(); }, 1500); });
    if (c.url && c.asked && !up) button("upload", t("upload"), "", () => act("upload", c.id)).title = t("uploadHint");
    if (c.url) button("review", t("review"), "plain", () => act("review", c.id));
    button("show", t("show"), "plain", () => act("show", c.id));
    button("keep", t(c.keep ? "kept" : "keep"), c.keep ? "" : "plain", () => act("keep", c.id)).setAttribute("aria-pressed", c.keep);
    button("delete", t(sure === c.id ? "sure" : "remove"), "plain danger", () => { if (sure !== c.id) { sure = c.id; setTimeout(() => { sure = ""; void draw(); }, 4000); return void draw(); } sure = ""; void act("delete", c.id); });
    return li;
  }));
  if (focused) document.querySelector(`[data-key="${focused}"]`)?.focus();
}
function words() {
  document.querySelectorAll("[data-t]").forEach((el) => (el.textContent = t(el.dataset.t)));
  void core.invoke("labels", { texts: [t("save", v.settings.minutes), t("open"), `${t("pause")} / ${t("resume")}`, t("quit")] });
}
$("language").append(...codes.map((c) => new Option(LANGUAGES[c], c)));
document.addEventListener("click", (e) => { const what = e.target.dataset?.act; if (what) void act(what); });
$("pause").onclick = () => set({ paused: !v.settings.paused });
$("learn").onclick = async (e) => { e.target.blur(); await core.invoke("learn", { on: !v.learning }); void draw(); };
$("folder").onclick = () => core.invoke("folder").catch((e) => alert(e)).then(draw);
for (const id of ["minutes", "limitGb"]) {
  $(id).oninput = () => { $(id).dataset.moving = 1; outputs(); };
  $(id).onchange = () => { delete $(id).dataset.moving; void set({ [id]: id === "minutes" ? Number($(id).value) : toGb($(id).value) }); $(id).blur(); };
}
for (const id of ["quality", "theme", "accent", "language", "game"]) $(id).onchange = () => { const value = $(id).value; $(id).blur(); void set({ [id]: value }); };
for (const id of ["share", "post", "startWithComputer"]) $(id).onchange = () => set({ [id]: $(id).checked });
event.listen("changed", draw);
event.listen("message", draw);
void draw();
setInterval(() => { if (!document.hidden || v?.learning) void draw(); }, 1000);
setInterval(() => { if (v?.learning) void draw(); }, 80);
