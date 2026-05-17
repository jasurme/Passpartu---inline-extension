import { build, context } from "esbuild";
import { mkdirSync, readFileSync } from "node:fs";

mkdirSync("dist", { recursive: true });

// Read .env (key=value lines) so the build can inject the proxy URL into the
// bundle. We deliberately don't bake the OpenAI/Tavily keys themselves —
// those live ONLY on the Cloudflare Worker; the extension only needs the
// proxy URL.
function loadDotEnv() {
  try {
    const raw = readFileSync(".env", "utf8");
    const out = {};
    for (const line of raw.split("\n")) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i.exec(line);
      if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
    }
    return out;
  } catch { return {}; }
}
const env = loadDotEnv();
if (!env.PROXY_URL) {
  console.warn("[build] WARNING: PROXY_URL is not set in .env. Free mode (no user-supplied keys) will fail until you deploy the proxy worker. See proxy/README.md.");
}

const shared = {
  bundle: true,
  format: "iife",
  target: ["firefox115", "chrome110"],
  logLevel: "info",
  legalComments: "none",
  sourcemap: false,
  define: {
    "process.env.PASSPARTU_PROXY_URL": JSON.stringify(env.PROXY_URL || ""),
  },
};

const targets = [
  { entryPoints: ["src/content.js"], outfile: "dist/content.js", ...shared },
  { entryPoints: ["src/background.js"], outfile: "dist/background.js", ...shared },
];

const watch = process.argv.includes("--watch");

if (watch) {
  for (const t of targets) {
    const ctx = await context(t);
    await ctx.watch();
  }
  console.log("[build] watching for changes…");
} else {
  await Promise.all(targets.map(build));
  console.log("[build] done");
}
