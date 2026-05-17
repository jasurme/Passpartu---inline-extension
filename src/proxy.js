// Proxy URL is injected at build time from the .env's PROXY_URL via esbuild
// --define. The exact identifier `process.env.PASSPARTU_PROXY_URL` is replaced
// with a literal string at bundle time (e.g. `"https://passpartu-api.you.workers.dev"`).
//
// IMPORTANT: do NOT wrap this in a `typeof process` guard — the guard runs at
// runtime in the browser, where `typeof process === "undefined"` short-circuits
// the whole expression to `""`, even though esbuild already substituted the
// inner identifier with the URL string. Just take the substituted value
// directly.

// eslint-disable-next-line no-undef
export const PROXY_URL = (process.env.PASSPARTU_PROXY_URL) || "";

export function openaiURL(useDevKeys) {
  return useDevKeys ? "https://api.openai.com/v1/chat/completions" : `${PROXY_URL}/openai/chat`;
}
export function anthropicURL(useDevKeys) {
  return useDevKeys ? "https://api.anthropic.com/v1/messages" : `${PROXY_URL}/anthropic/messages`;
}
export function tavilyURL(useDevKeys) {
  return useDevKeys ? "https://api.tavily.com/search" : `${PROXY_URL}/tavily/search`;
}
