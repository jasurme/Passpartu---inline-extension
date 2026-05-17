// Background script. Receives `{ type: 'passpartu:query', query }` messages
// from content scripts, calls the LLM, and returns `{ ok, answer }` or
// `{ ok: false, error }`.

import { callLLM, callLLMSelection, callLLMChat } from "./llm.js";
import { findAction } from "./selection-actions.js";
import { PROXY_URL } from "./proxy.js";

console.log("[Passpartu bg] starting, PROXY_URL =", PROXY_URL || "(EMPTY — bundle was built without .env PROXY_URL)");

const api = globalThis.browser ?? globalThis.chrome;

const DEFAULTS = {
  provider: "openai",
  model: "gpt-4o-mini",
  enabled: true,
  enableWebSearch: true,
  // Developer mode (default OFF). When OFF, all LLM + Tavily calls go through
  // our Cloudflare Worker proxy and the user pays nothing. When ON, the user's
  // own keys (apiKey, tavilyApiKey) are used and they hit OpenAI / Anthropic /
  // Tavily directly. Devs can pick any model from those providers.
  useDevKeys: false,
};

async function getSettings() {
  const stored = await api.storage.local.get(["settings", "apiKey", "tavilyApiKey"]);
  const settings = { ...DEFAULTS, ...(stored.settings || {}) };
  return {
    settings,
    apiKey: stored.apiKey || "",
    tavilyApiKey: stored.tavilyApiKey || "",
  };
}

api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "passpartu:chat") return handleChat(msg, sender, sendResponse);
  if (msg?.type === "passpartu:selection") return handleSelection(msg, sender, sendResponse);
  if (!msg || msg.type !== "passpartu:query") return false;
  console.log("[Passpartu bg] query received from tab", sender?.tab?.id, {
    query: msg.query,
    host: msg.host,
    platform: msg.platform?.id,
    ctxBefore: msg.context?.before?.length,
    ctxAfter: msg.context?.after?.length,
  });
  (async () => {
    try {
      const { settings, apiKey, tavilyApiKey } = await getSettings();
      console.log("[Passpartu bg] settings", {
        provider: settings.provider,
        model: settings.model,
        apiKey: apiKey ? "(set)" : "(MISSING)",
        tavily: tavilyApiKey ? "(set)" : "(none)",
        webSearch: !!settings.enableWebSearch,
      });
      const useDevKeys = !!settings.useDevKeys;
      if (useDevKeys && !apiKey) throw new Error("dev mode is on but no API key — turn off dev mode for free use, or paste your key in options");
      const answer = await callLLM({
        provider: settings.provider,
        model: settings.model,
        apiKey,
        query: msg.query,
        context: msg.context,
        host: msg.host,
        platform: msg.platform,
        tavilyApiKey,
        enableWebSearch: !!settings.enableWebSearch && (!useDevKeys || !!tavilyApiKey),
        useDevKeys,
      });
      console.log("[Passpartu bg] answer length:", answer?.length);
      sendResponse({ ok: true, answer });
    } catch (err) {
      console.warn("[Passpartu bg] error:", err);
      sendResponse({ ok: false, error: (err && err.message) || String(err) });
    }
  })();
  return true; // keep channel open for async sendResponse
});

function handleSelection(msg, sender, sendResponse) {
  console.log("[Passpartu bg] selection action", {
    action: msg.actionId,
    selectionLen: msg.selection?.length,
    host: msg.host,
    platform: msg.platform?.id,
  });
  (async () => {
    try {
      const action = findAction(msg.actionId);
      if (!action) throw new Error(`unknown action: ${msg.actionId}`);
      const { settings, apiKey, tavilyApiKey } = await getSettings();
      const useDevKeys = !!settings.useDevKeys;
      if (useDevKeys && !apiKey) throw new Error("dev mode is on but no API key — turn off dev mode for free use, or paste your key in options");
      const answer = await callLLMSelection({
        provider: settings.provider,
        model: settings.model,
        apiKey,
        action,
        selection: msg.selection,
        customPrompt: msg.customPrompt,
        host: msg.host,
        platform: msg.platform,
        tavilyApiKey,
        enableWebSearch: !!settings.enableWebSearch && (!useDevKeys || !!tavilyApiKey),
        useDevKeys,
      });
      console.log("[Passpartu bg] selection answer length:", answer?.length);
      sendResponse({ ok: true, answer });
    } catch (err) {
      console.warn("[Passpartu bg] selection error:", err);
      sendResponse({ ok: false, error: (err && err.message) || String(err) });
    }
  })();
  return true;
}

function handleChat(msg, sender, sendResponse) {
  console.log("[Passpartu bg] chat turn", {
    turns: msg.messages?.length,
    selectionLen: msg.selectedText?.length,
    host: msg.host,
    platform: msg.platform?.id,
  });
  (async () => {
    try {
      const { settings, apiKey, tavilyApiKey } = await getSettings();
      const useDevKeys = !!settings.useDevKeys;
      if (useDevKeys && !apiKey) throw new Error("dev mode is on but no API key — turn off dev mode for free use, or paste your key in options");
      const answer = await callLLMChat({
        provider: settings.provider,
        model: settings.model,
        apiKey,
        messages: msg.messages,
        selectedText: msg.selectedText,
        host: msg.host,
        platform: msg.platform,
        tavilyApiKey,
        enableWebSearch: !!settings.enableWebSearch && (!useDevKeys || !!tavilyApiKey),
        useDevKeys,
      });
      sendResponse({ ok: true, answer });
    } catch (err) {
      console.warn("[Passpartu bg] chat error:", err);
      sendResponse({ ok: false, error: (err && err.message) || String(err) });
    }
  })();
  return true;
}

// Initialize defaults on install so the options page shows sensible values.
api.runtime.onInstalled.addListener(async () => {
  const stored = await api.storage.local.get(["settings"]);
  if (!stored.settings) {
    await api.storage.local.set({ settings: DEFAULTS });
  }
});
