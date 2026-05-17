# Passpartu — Build instructions for AMO reviewers

This document explains exactly how to reproduce the `dist/` files inside the
submitted `.zip`. All instructions below are for a clean machine.

## Operating system

Any Unix-like system or Windows. Tested on:

- macOS 14+ (Sonoma) and 15 (Sequoia)
- Ubuntu 22.04 LTS and 24.04 LTS
- Windows 11 with WSL 2 (Ubuntu)

The build does not use any platform-specific tools.

## Required programs

| Tool | Required version | How to install |
|------|------------------|----------------|
| **Node.js** | 18.0.0 or newer (tested on 18, 20, 22) | https://nodejs.org/ — download the LTS `.pkg` (macOS) / `.msi` (Windows), or `nvm install 20` |
| **npm** | bundled with Node.js (≥ 9.0) | comes with Node — no separate install |

That's it. No global tools, no Python, no Rust, no compiler. Pure Node.

## One-time setup

```bash
# 1. Verify versions
node --version    # must print v18.0.0 or higher
npm --version     # must print 9.0.0 or higher

# 2. From the project root, install dependencies
npm install
```

`npm install` reads `package.json` + `package-lock.json` and pulls **two**
dev dependencies:

- `esbuild` — the bundler we use to combine `src/*.js` into `dist/*.js`
- `vitest` + `jsdom` — test runner (only needed if you want to run tests;
  not used at build time)

No production runtime dependencies — the extension is plain ES modules.

## Build

```bash
npm run build
```

This runs `node build.js`, which:

1. Reads `.env` (if present) to get `PROXY_URL`. If `.env` is absent (which
   it is in the source archive — see "Reviewer-relevant notes" below),
   `PROXY_URL` defaults to an empty string.
2. Calls `esbuild` programmatically (see `build.js` lines 1–35) twice:
   - `src/content.js` → `dist/content.js`
   - `src/background.js` → `dist/background.js`
3. Both are bundled as `iife`, target `firefox115` and `chrome110`, with no
   minification, no mangling, no transformations beyond ES-module resolution
   and JSX-free string literal concatenation. Comments are stripped
   (`legalComments: "none"`).
4. The proxy URL `process.env.PASSPARTU_PROXY_URL` is replaced with a
   string literal at build time via esbuild's `define` feature (see
   `build.js` lines 32–34). This is the **only** code transformation done
   beyond standard ES-module bundling.

After build, `dist/background.js` and `dist/content.js` exist and match
byte-for-byte what's in the submitted `.zip` package.

## Verify the bundle has no leaked secrets

```bash
grep -c 'sk-' dist/background.js dist/content.js   # must print 0:0:0:0
grep -c 'tvly-' dist/background.js dist/content.js # must print 0:0:0:0
```

The bundle contains only the public proxy URL.

## Run tests (optional, but proves the source is good)

```bash
npm test
```

Runs all 250 tests under `tests/unit/` and `tests/evals/` via vitest+jsdom.
Tests must pass on the submitted version.

## Reviewer-relevant notes

### What's in `.env` (not in the source archive)

The `.env` file in the developer's local environment contains:
```
PROXY_URL=https://passpartu-api.passpartu-api.workers.dev
```

That's the **only** value baked into the bundle by the build step. There
are no API keys in `.env` for the extension build — only the proxy URL.
The actual API keys (OpenAI, Tavily) live as Cloudflare Worker secrets,
not in any file in this repo.

To reproduce the exact submitted `dist/` output:

```bash
echo "PROXY_URL=https://passpartu-api.passpartu-api.workers.dev" > .env
npm run build
```

### What's NOT bundled

- `proxy/worker.js` — runs on Cloudflare Workers, never shipped in the
  extension. Included in the source archive for transparency.
- `src/ui/*.html`, `src/ui/*.js`, `src/ui/style.css` — the popup and
  options pages are loaded directly by the browser, not bundled.
- `tests/*` — never shipped.

### Source files map to bundles like this

```
dist/background.js  ←  src/background.js
                       + src/llm.js
                       + src/proxy.js
                       + src/selection-actions.js
                       + src/tools/web-search.js

dist/content.js     ←  src/content.js
                       + src/parser.js
                       + src/editor.js
                       + src/replacer.js
                       + src/platforms.js
                       + src/dedupe.js
                       + src/markdown.js
                       + src/selection-tools.js
                       + src/proxy.js
```

Every source file is hand-written, plain JavaScript. None are transpiled,
auto-generated, or copied from upstream libraries with modifications. The
only third-party tool is `esbuild` for bundling.

### Quickstart for a reviewer in 60 seconds

```bash
# (assuming Node 20 already installed)
unzip passpartu-source-0.1.0.zip
cd passpartu-source-0.1.0
echo "PROXY_URL=https://passpartu-api.passpartu-api.workers.dev" > .env
npm install
npm run build
diff <(unzip -p ../passpartu-0.1.0.zip dist/background.js) dist/background.js
diff <(unzip -p ../passpartu-0.1.0.zip dist/content.js) dist/content.js
# both diffs should be empty — the source reproduces the submitted bundle
```
