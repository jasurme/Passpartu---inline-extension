// Tavily web-search client + tool schemas.
//
// Tavily REST API:  POST https://api.tavily.com/search
// Auth:             Bearer <TAVILY_API_KEY>   (api_key in body also works)
// Body:             { query, max_results, search_depth, include_answer, ... }
// Response:         { answer, results: [{ title, url, content, score }] }
//
// We expose:
//   - tavilySearch({ apiKey, query, ... })         — direct call
//   - WEB_SEARCH_TOOL.openai / .anthropic          — tool definitions
//   - executeWebSearchToolCall(args, env)          — used inside the LLM loop

import { tavilyURL } from "../proxy.js";

export async function tavilySearch({ apiKey, query, maxResults = 5, depth = "advanced", useDevKeys = false, signal }) {
  if (useDevKeys && !apiKey) throw new Error("dev mode is on but no Tavily key is set in options");
  if (!query || !query.trim()) throw new Error("empty search query");
  const body = {
    query,
    max_results: maxResults,
    search_depth: depth,           // "basic" | "advanced"
    include_answer: true,
    include_raw_content: false,
    include_images: false,
  };
  const headers = { "Content-Type": "application/json" };
  if (useDevKeys) headers.Authorization = `Bearer ${apiKey}`;
  const res = await fetch(tavilyURL(useDevKeys), {
    method: "POST",
    signal,
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Tavily ${res.status}: ${truncate(text)}`);
  }
  const data = await res.json();
  return formatResults(data);
}

/**
 * Compact, plain-text formatting of a Tavily response — designed to be fed
 * back to the LLM as a tool result. Keeps the most useful bits (Tavily's
 * synthesized answer + the top sources) and limits each source's content to
 * a reasonable size so we don't blow the context budget.
 */
export function formatResults(data) {
  const out = [];
  if (data && typeof data.answer === "string" && data.answer.trim()) {
    out.push(`SUMMARY ANSWER FROM SEARCH:\n${data.answer.trim()}`);
    out.push("");
  }
  if (data && Array.isArray(data.results) && data.results.length) {
    out.push("TOP SOURCES:");
    for (const r of data.results) {
      out.push(`- ${r.title || "(untitled)"}`);
      if (r.url) out.push(`  ${r.url}`);
      if (r.content) out.push(`  ${truncate(r.content.replace(/\s+/g, " ").trim(), 400)}`);
    }
  }
  if (!out.length) return "(no results)";
  return out.join("\n");
}

function truncate(s, n = 400) {
  if (!s) return "";
  return s.length > n ? s.slice(0, n) + "…" : s;
}

// ----- Tool definitions ----------------------------------------------------

const WEB_SEARCH_DESCRIPTION =
  "Search the live web for current/recent information. Use this when the user's request " +
  "depends on facts that could have changed in the last week (current events, recent prices, " +
  "live status, latest releases, fresh statistics, who-is-doing-what-now). " +
  "DON'T use it for general knowledge, definitions, math, or things that haven't changed " +
  "(e.g. historical facts, well-established concepts). " +
  "Pick a focused, concise search query.";

export const WEB_SEARCH_TOOL = {
  openai: {
    type: "function",
    function: {
      name: "web_search",
      description: WEB_SEARCH_DESCRIPTION,
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Concise web search query" },
        },
        required: ["query"],
      },
    },
  },
  anthropic: {
    name: "web_search",
    description: WEB_SEARCH_DESCRIPTION,
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Concise web search query" },
      },
      required: ["query"],
    },
  },
};

/**
 * Execute a tool call from the LLM and return the formatted result.
 * Errors are caught and returned as a string so the LLM can react to them
 * (rather than aborting the whole request).
 */
export async function executeWebSearchToolCall(args, { tavilyApiKey, useDevKeys, signal } = {}) {
  try {
    const query = args && typeof args.query === "string" ? args.query : "";
    return await tavilySearch({ apiKey: tavilyApiKey, query, useDevKeys, signal });
  } catch (err) {
    return `[web_search error: ${(err && err.message) || String(err)}]`;
  }
}
