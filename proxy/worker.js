// Passpartu proxy — Cloudflare Worker.
//
// Holds the OpenAI / Anthropic / Tavily API keys server-side so they NEVER
// appear in the extension bundle. The extension POSTs requests to this worker;
// we forward them to the upstream API with our key, then return the response
// to the extension verbatim. No request body inspection, no response munging.
//
// Routes:
//   POST /openai/chat          → api.openai.com/v1/chat/completions
//   POST /anthropic/messages   → api.anthropic.com/v1/messages
//   POST /tavily/search        → api.tavily.com/search
//   GET  /health               → 200 OK
//
// Required Cloudflare Worker secrets (set via `wrangler secret put X`):
//   OPENAI_API_KEY, ANTHROPIC_API_KEY (optional), TAVILY_API_KEY
//
// Rate limiting: configured via Cloudflare's rate-limit rules in the dashboard
// (no code needed). See proxy/README.md for the recipe.

const ROUTES = {
  "/openai/chat": {
    upstream: "https://api.openai.com/v1/chat/completions",
    auth: (env) => ({ Authorization: `Bearer ${env.OPENAI_API_KEY}` }),
  },
  "/anthropic/messages": {
    upstream: "https://api.anthropic.com/v1/messages",
    auth: (env) => ({
      "x-api-key": env.ANTHROPIC_API_KEY || "",
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    }),
  },
  "/tavily/search": {
    upstream: "https://api.tavily.com/search",
    auth: (env) => ({ Authorization: `Bearer ${env.TAVILY_API_KEY}` }),
  },
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return new Response(null, { headers: cors(request) });
    if (request.method === "GET" && url.pathname === "/health") {
      return new Response("ok", { headers: { ...cors(request), "Content-Type": "text/plain" } });
    }
    if (request.method !== "POST") {
      return json({ error: "method not allowed" }, 405, request);
    }

    // Origin gate: only our extension is allowed to call this proxy. The
    // origin string varies by browser:
    //   Firefox: moz-extension://<uuid>
    //   Chrome:  chrome-extension://<id>
    // Some browsers omit Origin or send "null" for extension fetches; we accept
    // those too because the proxy isn't a security boundary on its own — it's
    // for blocking random websites from using our keys.
    if (!isAllowedOrigin(request.headers.get("Origin"))) {
      return json({ error: "forbidden origin" }, 403, request);
    }

    const route = ROUTES[url.pathname];
    if (!route) return json({ error: "not found" }, 404, request);

    const body = await request.text(); // 1MB max in workers; LLM bodies are way under
    const upstreamRes = await fetch(route.upstream, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...route.auth(env) },
      body,
    });

    const respBody = await upstreamRes.text();
    return new Response(respBody, {
      status: upstreamRes.status,
      headers: {
        "Content-Type": upstreamRes.headers.get("Content-Type") || "application/json",
        ...cors(request),
      },
    });
  },
};

function cors(request) {
  const origin = request.headers.get("Origin");
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function isAllowedOrigin(origin) {
  if (!origin || origin === "null") return true; // extensions sometimes omit/null
  return origin.startsWith("moz-extension://") || origin.startsWith("chrome-extension://");
}

function json(obj, status, request) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", ...cors(request) },
  });
}
