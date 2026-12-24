const { core, event } = window.__TAURI__;
let last = "saving";
async function draw() {
  const v = await core.invoke("view");
  pick(v.settings.language);
  look(v.settings.theme);
  document.querySelector("p").style.borderColor = v.settings.accent;
  document.getElementById("text").textContent = last === "update" ? t("update", v.status.newest?.version) : last === "connected" ? t("connected", v.status.name) : t(last);
}
event.listen("message", (e) => { last = e.payload; void draw(); });
// The first note arrives before this page has loaded.
core.invoke("view").then((v) => { if (!v.status.saving && v.status.messageAt > v.now - 5000) last = v.status.message; else if (!v.status.saving && v.status.newest?.version) last = "update"; void draw(); });
