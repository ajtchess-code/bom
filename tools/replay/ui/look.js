// Dark unless the settings say otherwise. The last choice is kept here too, so that a window opens in it.
const dim = matchMedia("(prefers-color-scheme: light)");
let chosen = localStorage.getItem("look") ?? "dark";
function look(theme) {
  if (theme && theme !== chosen) localStorage.setItem("look", (chosen = theme));
  document.documentElement.dataset.look = chosen === "light" || (chosen === "system" && dim.matches) ? "light" : "dark";
}
dim.addEventListener("change", () => look());
look();
