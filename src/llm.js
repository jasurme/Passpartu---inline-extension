// LLM client. Runs in the background script so the API key never enters page
// context and CORS works.
//
// Features:
//   - Two paths: inline `%query%` (callLLM) and selection-driven (callLLMSelection).
//   - Current datetime injected at the top of every USER message so the model
//     can reason about time-sensitive requests (e.g. "Elon's net worth", "today's
//     news"). System prompt stays static so the prompt-cache prefix is stable.
//   - Tool calling: web_search via Tavily. The model decides whether to call
//     it before producing the final answer. We loop up to MAX_TOOL_ITERATIONS
//     times.
//   - Prompt caching:
//       OpenAI  — automatic for prefixes ≥ 1024 tokens (no per-request opt-in).
//                 We keep the system prompt verbatim across requests so the
//                 longest cacheable prefix stays stable.
//       Anthropic — opt-in via `cache_control: { type: "ephemeral" }` markers.
//                   We mark the system prompt block as cacheable. Cache only
//                   activates above each model's minimum (1024 / 2048 tokens),
//                   but the markers are harmless when below that threshold.

import { WEB_SEARCH_TOOL, executeWebSearchToolCall } from "./tools/web-search.js";
import { openaiURL, anthropicURL } from "./proxy.js";

const MAX_TOKENS = 2000;
const MAX_TOOL_ITERATIONS = 4;

// ----- System prompts ------------------------------------------------------

const SYSTEM_PROMPT = [
  "You are Passpartu — a tool that writes text directly into a piece the user is composing.",
  "The user marks a request with `%request` (sometimes `%request%`). Your output replaces that marker.",
  "",
  "RULES:",
  "1. Output ONLY the replacement text. No preamble, no quotes around it, no \"Here's…\", no markdown headers, no closing remarks.",
  "2. Make the result read naturally between the BEFORE-CONTEXT and AFTER-CONTEXT. If the BEFORE ends mid-sentence, continue the sentence; if it ends at a period, start a new one.",
  "3. Match the style, tone, register, vocabulary, and language of the surrounding text. Tweet-shaped → terse; technical post → technical; casual chat → casual; formal email → formal.",
  "4. Length is adaptive: a short factual question gets a short answer; a request like \"explain X\" or \"continue this paragraph\" can be a paragraph or several. Match the density of the surrounding text.",
  "5. Do NOT repeat the BEFORE-CONTEXT or paraphrase the AFTER-CONTEXT in your output.",
  "6. Use the same line-break style as the surrounding text. If the document is in flowing paragraphs, write paragraphs; if it's bulleted, use bullets.",
  "7. Never apologize, never add disclaimers, never refuse for stylistic reasons.",
  "",
  "TOOLS:",
  "- web_search: call this when the user's request depends on current/recent information you can't reliably know (e.g. today's date, current prices, recent events, live status). Pick a focused query.",
  "- DON'T call web_search for general knowledge, math, definitions, or anything stable.",
  "- After receiving search results, write the final answer using them. Do NOT cite URLs unless the surrounding text already contains links.",
].join("\n");

const SELECTION_SYSTEM_PROMPT = [
  "You are Passpartu — a tool that explains text the user has selected on a webpage.",
  "Your output is shown in a popup next to the selection.",
  "",
  "RULES:",
  "1. Output ONLY the explanation. No preamble, no quotes, no closing remarks.",
  "2. Match the language of the SELECTED TEXT.",
  "3. Markdown formatting (bold, lists, inline `code`) is welcome when it aids clarity.",
  "4. Never apologize, never add disclaimers, never refuse for stylistic reasons.",
  "",
  "TOOLS:",
  "- web_search: call when the explanation requires current/recent info (e.g. 'what is this 2026 protocol'). Otherwise don't.",
].join("\n");

// ----- Datetime preamble ---------------------------------------------------

/**
 * Format the current time in a way that gives the model both machine- and
 * human-readable information. Time is in the user's locale via Intl APIs but
 * also includes UTC ISO so there's no ambiguity.
 */
export function formatNow(now = new Date()) {
  const iso = now.toISOString();
  const utc = now.toUTCString();
  let local = "";
  try {
    local = new Intl.DateTimeFormat(undefined, {
      dateStyle: "full",
      timeStyle: "long",
    }).format(now);
  } catch {
    local = utc;
  }
  return { iso, utc, local };
}

function dateTimePreamble(now) {
  const t = formatNow(now);
  return `[CURRENT TIME: ${t.iso} • ${t.local}]`;
}

// ----- Inline marker (`%query%`) path --------------------------------------

/**
 * Build the user-message content for the inline-marker flow.
 * Exported for tests so we can assert on the prompt shape.
 */
export function buildUserMessage({ query, context, host, platform, now = new Date() }) {
  const before = (context && context.before) || "";
  const after = (context && context.after) || "";
  const lines = [];

  // Always-on datetime: time-sensitive requests need this.
  lines.push(dateTimePreamble(now));
  lines.push("");

  if (platform && platform.id) {
    const name = platform.displayName || platform.id;
    lines.push(`PLATFORM: ${name}${host ? ` (${host})` : ""}`);
    if (platform.styleHint) {
      lines.push("Platform style hint:");
      lines.push(platform.styleHint);
    }
    lines.push("");
  } else if (host) {
    lines.push(`Page: ${host}`);
    lines.push("");
  }

  lines.push(
    "BEFORE-CONTEXT (text immediately before the marker):",
    "<<<",
    before || "(empty)",
    ">>>",
    "",
    "AFTER-CONTEXT (text immediately after the marker):",
    "<<<",
    after || "(empty)",
    ">>>",
    "",
    "USER REQUEST (everything they typed after `%`):",
    "<<<",
    query,
    ">>>",
    "",
    "Write the text that should appear in place of the marker. Output only that text. " +
      "When the surrounding text and the platform style hint conflict, follow the surrounding text.",
  );
  return lines.join("\n");
}

export async function callLLM({ provider, model, apiKey, query, context, host, platform, tavilyApiKey, enableWebSearch, useDevKeys, signal, now }) {
  if (useDevKeys && !apiKey) throw new Error("dev mode is on but no API key is set in options");
  if (!query || !query.trim()) throw new Error("empty query");
  const userMessage = buildUserMessage({ query, context, host, platform, now });
  return runProvider({
    provider, model, apiKey,
    systemPrompt: SYSTEM_PROMPT,
    userMessage,
    tavilyApiKey, enableWebSearch, useDevKeys,
    signal,
  });
}

// ----- Selection path ------------------------------------------------------

export function buildSelectionMessage({ action, selection, customPrompt, host, platform, now = new Date() }) {
  if (!action || typeof action !== "object") throw new Error("buildSelectionMessage: action required");
  const instruction = action.needsCustomPrompt
    ? (customPrompt || "").trim()
    : action.prompt;
  if (!instruction) throw new Error("buildSelectionMessage: empty instruction");

  const lines = [];
  lines.push(dateTimePreamble(now));
  lines.push("");
  if (platform && platform.id) {
    lines.push(`PLATFORM: ${platform.displayName || platform.id}${host ? ` (${host})` : ""}`);
    if (platform.styleHint) {
      lines.push("Platform style hint:");
      lines.push(platform.styleHint);
    }
    lines.push("");
  } else if (host) {
    lines.push(`Page: ${host}`, "");
  }
  lines.push(
    `ACTION: ${action.id}`,
    "",
    "INSTRUCTION:",
    "<<<",
    instruction,
    ">>>",
    "",
    "SELECTED TEXT (apply the instruction to this):",
    "<<<",
    selection || "",
    ">>>",
    "",
    "Output only the result. When the surrounding context and the platform style hint conflict, follow the surrounding text.",
  );
  return lines.join("\n");
}

export async function callLLMSelection({ provider, model, apiKey, action, selection, customPrompt, host, platform, tavilyApiKey, enableWebSearch, useDevKeys, signal, now }) {
  if (useDevKeys && !apiKey) throw new Error("dev mode is on but no API key is set in options");
  if (!selection || !selection.trim()) throw new Error("empty selection");
  const userMessage = buildSelectionMessage({ action, selection, customPrompt, host, platform, now });
  return runProvider({
    provider, model, apiKey,
    systemPrompt: SELECTION_SYSTEM_PROMPT,
    userMessage,
    tavilyApiKey, enableWebSearch, useDevKeys,
    signal,
  });
}

// ----- Provider runner with tool-call loop --------------------------------

async function runProvider({ provider, model, apiKey, systemPrompt, userMessage, tavilyApiKey, enableWebSearch, useDevKeys, signal }) {
  // Web search is available in BOTH free mode (proxy holds Tavily key) and
  // dev mode (user supplied tavilyApiKey). Free mode treats enableWebSearch
  // as the only gate.
  const useTools = !!enableWebSearch && (!useDevKeys || !!tavilyApiKey);
  if (provider === "anthropic") {
    return runAnthropic({ model, apiKey, systemPrompt, userMessage, useTools, tavilyApiKey, useDevKeys, signal });
  }
  return runOpenAI({ model, apiKey, systemPrompt, userMessage, useTools, tavilyApiKey, useDevKeys, signal });
}

// ---- OpenAI: tool-call loop ----------------------------------------------

async function runOpenAI({ model, apiKey, systemPrompt, userMessage, useTools, tavilyApiKey, useDevKeys, signal }) {
  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userMessage },
  ];

  for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
    const body = {
      model: model || "gpt-4o-mini",
      messages,
      temperature: 0.4,
      max_tokens: MAX_TOKENS,
    };
    if (useTools) {
      body.tools = [WEB_SEARCH_TOOL.openai];
      body.tool_choice = "auto";
    }
    const res = await fetch(openaiURL(useDevKeys), {
      method: "POST",
      signal,
      headers: openaiHeaders(useDevKeys, apiKey),
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(friendlyError("OpenAI", res.status, text));
    }
    const data = await res.json();
    logUsage("openai", "inline", data);
    const choice = data?.choices?.[0];
    if (!choice) throw new Error("OpenAI: malformed response (no choices)");
    const msg = choice.message;
    if (!msg) throw new Error("OpenAI: malformed response (no message)");

    // Tool calls? Execute and loop.
    if (Array.isArray(msg.tool_calls) && msg.tool_calls.length) {
      // Append the assistant message verbatim, then a "tool" message per call.
      messages.push(msg);
      for (const tc of msg.tool_calls) {
        const args = safeParseJSON(tc.function?.arguments);
        const out = await dispatchTool(tc.function?.name, args, { tavilyApiKey, useDevKeys, signal });
        messages.push({ role: "tool", tool_call_id: tc.id, content: out });
      }
      continue;
    }

    if (typeof msg.content === "string" && msg.content.trim()) return msg.content.trim();
    throw new Error("OpenAI: empty content in final response");
  }
  throw new Error("OpenAI: exceeded MAX_TOOL_ITERATIONS without final answer");
}

// ---- Anthropic: tool-call loop -------------------------------------------

async function runAnthropic({ model, apiKey, systemPrompt, userMessage, useTools, tavilyApiKey, useDevKeys, signal }) {
  // System as content blocks so we can attach cache_control. Anthropic ignores
  // the marker if the prefix is below the model's caching threshold.
  const systemBlocks = [
    { type: "text", text: systemPrompt, cache_control: { type: "ephemeral" } },
  ];
  const messages = [{ role: "user", content: userMessage }];

  for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
    const body = {
      model: model || "claude-haiku-4-5-20251001",
      max_tokens: MAX_TOKENS,
      system: systemBlocks,
      messages,
    };
    if (useTools) body.tools = [WEB_SEARCH_TOOL.anthropic];

    const res = await fetch(anthropicURL(useDevKeys), {
      method: "POST",
      signal,
      headers: anthropicHeaders(useDevKeys, apiKey),
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(friendlyError("Anthropic", res.status, text));
    }
    const data = await res.json();
    logUsage("anthropic", "inline", data);
    const blocks = Array.isArray(data?.content) ? data.content : [];

    // Find any tool_use blocks.
    const toolUses = blocks.filter((b) => b.type === "tool_use");
    if (toolUses.length) {
      messages.push({ role: "assistant", content: blocks });
      const toolResults = [];
      for (const tu of toolUses) {
        const out = await dispatchTool(tu.name, tu.input, { tavilyApiKey, useDevKeys, signal });
        toolResults.push({ type: "tool_result", tool_use_id: tu.id, content: out });
      }
      messages.push({ role: "user", content: toolResults });
      continue;
    }

    // No tool calls — collect text blocks.
    const text = blocks.filter((b) => b.type === "text").map((b) => b.text || "").join("");
    if (text.trim()) return text.trim();
    throw new Error("Anthropic: empty content in final response");
  }
  throw new Error("Anthropic: exceeded MAX_TOOL_ITERATIONS without final answer");
}

// ---- Tool dispatch -------------------------------------------------------

async function dispatchTool(name, args, env) {
  if (name === "web_search") return executeWebSearchToolCall(args || {}, env);
  return `[unknown tool: ${name}]`;
}

function safeParseJSON(s) {
  if (!s) return {};
  try { return JSON.parse(s); } catch { return {}; }
}

function truncate(s, n = 240) {
  if (!s) return "";
  return s.length > n ? s.slice(0, n) + "…" : s;
}

// Translate provider error responses into something users can understand
// (and act on) instead of dumping raw JSON into the chat bubble. Falls back
// to a truncated version of the raw payload if we don't recognize the shape.
function friendlyError(provider, status, rawText) {
  let parsed = null;
  try { parsed = JSON.parse(rawText); } catch { /* */ }
  const innerMsg = parsed?.error?.message || parsed?.error || parsed?.message || "";
  const code = parsed?.error?.code || parsed?.error?.type || "";
  if (status === 403 && /unsupported.*country|region|territory/i.test(innerMsg)) {
    return `${provider} blocked the request from this region. The proxy needs Cloudflare Smart Placement enabled (proxy/wrangler.toml: placement.mode = "smart"), then redeploy. If you're a developer using your own key in dev mode, you may need a VPN to a supported country.`;
  }
  if (status === 401) return `${provider} 401: API key is invalid or expired.`;
  if (status === 429) return `${provider} 429: rate limited or quota exceeded. Wait a moment, then retry.`;
  if (status === 500 || status === 502 || status === 503) return `${provider} ${status}: upstream is temporarily unavailable. Retry in a few seconds.`;
  if (innerMsg) return `${provider} ${status}: ${truncate(innerMsg, 200)}`;
  return `${provider} ${status}: ${truncate(rawText)}`;
}

// Print cache-hit telemetry from each LLM response. Both providers return
// per-call usage stats; we surface them so we can see whether caching is
// actually firing.
//
// OpenAI:    usage.prompt_tokens_details.cached_tokens — bytes that hit
//            their automatic cache. Caching activates on stable prefixes
//            ≥ 1024 tokens; below that, cached_tokens is always 0.
// Anthropic: usage.cache_creation_input_tokens / cache_read_input_tokens —
//            "creation" is bytes written into the cache on this turn,
//            "read" is bytes served from cache. Activates on prefixes
//            marked with cache_control: ephemeral and large enough to
//            cross the model's threshold.
function logUsage(provider, label, data) {
  try {
    const u = data && data.usage;
    if (!u) return;
    if (provider === "anthropic") {
      const inT = u.input_tokens || 0;
      const cacheCreate = u.cache_creation_input_tokens || 0;
      const cacheRead = u.cache_read_input_tokens || 0;
      const total = inT + cacheCreate + cacheRead;
      const hitPct = total ? Math.round((cacheRead / total) * 100) : 0;
      console.log(`[Passpartu bg] anthropic ${label} usage`, {
        input_new: inT, cache_create: cacheCreate, cache_read: cacheRead,
        total_in: total, output: u.output_tokens || 0,
        cache_hit_pct: `${hitPct}%`,
      });
    } else {
      const promptT = u.prompt_tokens || 0;
      const cached = (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) || 0;
      const hitPct = promptT ? Math.round((cached / promptT) * 100) : 0;
      console.log(`[Passpartu bg] openai ${label} usage`, {
        prompt: promptT, cached, completion: u.completion_tokens || 0,
        cache_hit_pct: `${hitPct}%`,
      });
    }
  } catch { /* */ }
}

// ----- Chat path (multi-turn about a selection) ---------------------------
//
// The selection-toolbar's "Ask…" button opens a mini chat. We keep a
// conversation history in the content script and forward it here. The first
// user turn is wrapped with the selected-text context so the model knows
// what we're discussing without needing it repeated each turn.

const CHAT_SYSTEM_PROMPT = [
  "You are Passpartu in chat mode. The user selected some text on a webpage and is",
  "discussing it with you in a small popup chat. Answer concisely and directly.",
  "",
  "RULES:",
  "1. Match the language of the SELECTED TEXT (English ↔ English, Spanish ↔ Spanish, etc).",
  "2. No preamble. No 'Sure!' / 'Of course!'. Just the answer.",
  "3. The user can see the selected text — don't quote it back at length unless they ask.",
  "4. Keep replies short to medium by default. Go longer only when the user asks for depth.",
  "5. Use markdown sparingly: short bullets are fine, headers are usually not.",
  "",
  "TOOLS:",
  "- web_search: call when the user asks something current that the selected text doesn't cover.",
].join("\n");

/**
 * Build the chat messages array sent to the provider. Wraps the FIRST user
 * turn with the context preamble; subsequent turns pass through unchanged.
 */
export function buildChatMessages({ messages, selectedText, host, platform, now = new Date() }) {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error("buildChatMessages: messages array required");
  }
  const preambleLines = [];
  preambleLines.push(dateTimePreamble(now));
  preambleLines.push("");
  if (platform && platform.id) {
    preambleLines.push(`PLATFORM: ${platform.displayName || platform.id}${host ? ` (${host})` : ""}`);
    if (platform.styleHint) {
      preambleLines.push("Platform style hint:");
      preambleLines.push(platform.styleHint);
    }
    preambleLines.push("");
  } else if (host) {
    preambleLines.push(`Page: ${host}`, "");
  }
  // Only include the SELECTED TEXT block when there is one. The global chat
  // (triggered by P,P with nothing selected) sends an empty string here and
  // shouldn't have a vacuous "<<<  >>>" block in the prompt.
  if (selectedText && String(selectedText).trim()) {
    preambleLines.push(
      "SELECTED TEXT (you and the user are discussing this):",
      "<<<",
      selectedText,
      ">>>",
      "",
    );
  }
  preambleLines.push("USER QUESTION:");
  const preamble = preambleLines.join("\n");
  const out = messages.map((m, i) => {
    if (i === 0 && m.role === "user") {
      return { role: "user", content: `${preamble}\n${m.content || ""}` };
    }
    return { role: m.role, content: m.content || "" };
  });
  return out;
}

export async function callLLMChat({ provider, model, apiKey, messages, selectedText, host, platform, tavilyApiKey, enableWebSearch, useDevKeys, signal, now }) {
  if (useDevKeys && !apiKey) throw new Error("dev mode is on but no API key is set in options");
  if (!Array.isArray(messages) || messages.length === 0) throw new Error("empty chat history");
  const built = buildChatMessages({ messages, selectedText, host, platform, now });
  const useTools = !!enableWebSearch && (!useDevKeys || !!tavilyApiKey);
  if (provider === "anthropic") {
    return runAnthropicChat({ model, apiKey, systemPrompt: CHAT_SYSTEM_PROMPT, messages: built, useTools, tavilyApiKey, useDevKeys, signal });
  }
  return runOpenAIChat({ model, apiKey, systemPrompt: CHAT_SYSTEM_PROMPT, messages: built, useTools, tavilyApiKey, useDevKeys, signal });
}

async function runOpenAIChat({ model, apiKey, systemPrompt, messages, useTools, tavilyApiKey, useDevKeys, signal }) {
  const msgs = [{ role: "system", content: systemPrompt }, ...messages];
  for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
    const body = { model: model || "gpt-4o-mini", messages: msgs, temperature: 0.4, max_tokens: MAX_TOKENS };
    if (useTools) { body.tools = [WEB_SEARCH_TOOL.openai]; body.tool_choice = "auto"; }
    const res = await fetch(openaiURL(useDevKeys), {
      method: "POST", signal,
      headers: openaiHeaders(useDevKeys, apiKey),
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(friendlyError("OpenAI", res.status, await res.text().catch(() => "")));
    const data = await res.json();
    logUsage("openai", "chat", data);
    const choice = data?.choices?.[0];
    const m = choice && choice.message;
    if (!m) throw new Error("OpenAI: malformed chat response");
    if (Array.isArray(m.tool_calls) && m.tool_calls.length) {
      msgs.push(m);
      for (const tc of m.tool_calls) {
        const args = safeParseJSON(tc.function?.arguments);
        const out = await dispatchTool(tc.function?.name, args, { tavilyApiKey, useDevKeys, signal });
        msgs.push({ role: "tool", tool_call_id: tc.id, content: out });
      }
      continue;
    }
    if (typeof m.content === "string" && m.content.trim()) return m.content.trim();
    throw new Error("OpenAI: empty chat reply");
  }
  throw new Error("OpenAI chat: exceeded MAX_TOOL_ITERATIONS");
}

async function runAnthropicChat({ model, apiKey, systemPrompt, messages, useTools, tavilyApiKey, useDevKeys, signal }) {
  const sys = [{ type: "text", text: systemPrompt, cache_control: { type: "ephemeral" } }];
  const msgs = messages.slice();
  for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter++) {
    const body = { model: model || "claude-haiku-4-5-20251001", max_tokens: MAX_TOKENS, system: sys, messages: msgs };
    if (useTools) body.tools = [WEB_SEARCH_TOOL.anthropic];
    const res = await fetch(anthropicURL(useDevKeys), {
      method: "POST", signal,
      headers: anthropicHeaders(useDevKeys, apiKey),
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(friendlyError("Anthropic", res.status, await res.text().catch(() => "")));
    const data = await res.json();
    logUsage("anthropic", "chat", data);
    const blocks = Array.isArray(data?.content) ? data.content : [];
    const toolUses = blocks.filter((b) => b.type === "tool_use");
    if (toolUses.length) {
      msgs.push({ role: "assistant", content: blocks });
      const toolResults = [];
      for (const tu of toolUses) {
        const out = await dispatchTool(tu.name, tu.input, { tavilyApiKey, useDevKeys, signal });
        toolResults.push({ type: "tool_result", tool_use_id: tu.id, content: out });
      }
      msgs.push({ role: "user", content: toolResults });
      continue;
    }
    const text = blocks.filter((b) => b.type === "text").map((b) => b.text || "").join("");
    if (text.trim()) return text.trim();
    throw new Error("Anthropic: empty chat reply");
  }
  throw new Error("Anthropic chat: exceeded MAX_TOOL_ITERATIONS");
}

// HTTP header helpers — proxy mode uses no auth (worker injects the key);
// dev mode uses the user-supplied key.
function openaiHeaders(useDevKeys, apiKey) {
  const h = { "Content-Type": "application/json" };
  if (useDevKeys) h.Authorization = `Bearer ${apiKey}`;
  return h;
}
function anthropicHeaders(useDevKeys, apiKey) {
  const h = { "Content-Type": "application/json" };
  if (useDevKeys) {
    h["x-api-key"] = apiKey;
    h["anthropic-version"] = "2023-06-01";
    h["anthropic-dangerous-direct-browser-access"] = "true";
  }
  // In proxy mode the worker adds these headers; we send none.
  return h;
}

// Exported for tests:
export const _internals = {
  SYSTEM_PROMPT,
  SELECTION_SYSTEM_PROMPT,
  CHAT_SYSTEM_PROMPT,
  MAX_TOKENS,
  MAX_TOOL_ITERATIONS,
  dateTimePreamble,
  runOpenAI,
  runAnthropic,
  openaiHeaders,
  anthropicHeaders,
};
