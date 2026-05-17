const api = globalThis.browser ?? globalThis.chrome;

const $enabled = document.getElementById("enabled");
const $status = document.getElementById("status");
const $opt = document.getElementById("open-options");

(async function init() {
  const stored = await api.storage.local.get(["settings"]);
  const settings = stored.settings || {};
  $enabled.checked = settings.enabled !== false;
  if (settings.useDevKeys) {
    const apiKey = (await api.storage.local.get(["apiKey"])).apiKey;
    $status.textContent = apiKey ? "Developer mode: using your own API key." : "Developer mode is on but no API key — open Settings.";
    $status.classList.toggle("warn", !apiKey);
  } else {
    $status.textContent = "Free for everyone — no key needed.";
    $status.classList.remove("warn");
  }
})();

$enabled.addEventListener("change", async () => {
  const stored = await api.storage.local.get(["settings"]);
  const settings = stored.settings || {};
  settings.enabled = $enabled.checked;
  await api.storage.local.set({ settings });
});

$opt.addEventListener("click", () => {
  if (api.runtime.openOptionsPage) api.runtime.openOptionsPage();
});
