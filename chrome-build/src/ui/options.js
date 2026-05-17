const api = globalThis.browser ?? globalThis.chrome;

const $ = (id) => document.getElementById(id);
const els = {
  enabled: $("enabled"),
  enableWebSearch: $("enableWebSearch"),
  useDevKeys: $("useDevKeys"),
  devSection: $("dev-section"),
  devFields: $("dev-fields"),
  devToggle: $("dev-toggle"),
  modelSelect: $("modelSelect"),
  customModel: $("customModel"),
  customModelLabel: $("customModelLabel"),
  apiKey: $("apiKey"),
  tavilyApiKey: $("tavilyApiKey"),
  save: $("save"),
  saveStatus: $("save-status"),
};

(async function init() {
  const stored = await api.storage.local.get(["settings", "apiKey", "tavilyApiKey"]);
  const s = stored.settings || {};
  els.enabled.checked = s.enabled !== false;
  els.enableWebSearch.checked = s.enableWebSearch !== false;
  els.useDevKeys.checked = !!s.useDevKeys;
  els.apiKey.value = stored.apiKey || "";
  els.tavilyApiKey.value = stored.tavilyApiKey || "";
  applyModel(s.model);
  // Auto-show Developer section if the user already turned it on previously,
  // so they don't have to re-find the gear button.
  if (s.useDevKeys) revealDev();
  syncDevFields();
})();

function syncDevFields() { els.devFields.disabled = !els.useDevKeys.checked; }

function revealDev() { els.devSection.hidden = false; els.devToggle.classList.add("active"); }
function hideDev()   { els.devSection.hidden = true;  els.devToggle.classList.remove("active"); }

function applyModel(modelStr) {
  if (!modelStr) return;
  const opt = Array.from(els.modelSelect.options).find((o) => o.value === modelStr);
  if (opt) { els.modelSelect.value = modelStr; els.customModel.value = ""; }
  else { els.modelSelect.value = "__custom__"; els.customModel.value = modelStr; }
  toggleCustomField();
}

function toggleCustomField() {
  els.customModelLabel.hidden = els.modelSelect.value !== "__custom__";
}

function effectiveModel() {
  if (els.modelSelect.value === "__custom__") return els.customModel.value.trim();
  return els.modelSelect.value;
}

els.useDevKeys.addEventListener("change", syncDevFields);
els.modelSelect.addEventListener("change", toggleCustomField);
els.devToggle.addEventListener("click", () => {
  if (els.devSection.hidden) revealDev();
  else hideDev();
});

els.save.addEventListener("click", async () => {
  const settings = {
    enabled: els.enabled.checked,
    enableWebSearch: els.enableWebSearch.checked,
    useDevKeys: els.useDevKeys.checked,
    provider: "openai",
    model: effectiveModel() || "gpt-4o-mini",
  };
  await api.storage.local.set({
    settings,
    apiKey: els.apiKey.value.trim(),
    tavilyApiKey: els.tavilyApiKey.value.trim(),
  });
  els.saveStatus.textContent = "Saved.";
  setTimeout(() => { els.saveStatus.textContent = ""; }, 1800);
});
