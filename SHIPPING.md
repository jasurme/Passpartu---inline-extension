# Shipping Passpartu to Firefox AMO

End-to-end checklist to take this code from your laptop to the Firefox Add-ons store, with the proxy backing it so users get free LLM access without seeing your keys.

```
your laptop ─►  Cloudflare Worker (holds keys)  ◄──  Passpartu in user's browser
              (proxy/worker.js)                       (xpi from AMO)
```

---

## Phase 1 — Deploy the proxy (Cloudflare Worker)

Free tier: 100,000 requests/day. Plenty for a launch.

```bash
# 1. Install wrangler (one-time)
npm i -g wrangler

# 2. Sign in (opens browser)
wrangler login

# 3. Set the secrets (NEVER commit; wrangler stores them on Cloudflare's side)
cd proxy
wrangler secret put OPENAI_API_KEY      # paste your sk-…
wrangler secret put TAVILY_API_KEY      # paste your tvly-…
wrangler secret put ANTHROPIC_API_KEY   # optional, paste sk-ant-…

# 4. Deploy
wrangler deploy
# → outputs:  https://passpartu-api.<your-subdomain>.workers.dev

# 5. Smoke-test
curl https://passpartu-api.<your-subdomain>.workers.dev/health
# → ok
```

**Add safety rails (do this before any user has the extension):**

1. **Cloudflare → WAF → Rate limiting**: 60 req / 1 min per IP, 10-minute block. See [proxy/README.md](proxy/README.md).
2. **OpenAI dashboard → Usage limits**: hard cap at $20–50/month. Set a soft cap warning at 50% so you get an email.
3. **Tavily dashboard**: also has a usage cap. Set it.

Without those, a single attacker who finds your worker URL can run up your bill.

---

## Phase 2 — Build the extension with the proxy URL baked in

```bash
# 1. In project root, put the proxy URL in .env
echo "PROXY_URL=https://passpartu-api.<your-subdomain>.workers.dev" >> .env

# 2. Build
npm install
npm run build
# → produces dist/content.js and dist/background.js with the proxy URL inlined.

# 3. Verify the bundle:
grep -o "passpartu-api[^\"']*" dist/background.js | head -3
# → should print your proxy URL
grep -i "sk-" dist/background.js
# → must print NOTHING. If it does, your key leaked into the bundle. Stop and audit.
```

---

## Phase 3 — Test locally before submitting

```bash
# Run the test suite
npm test
# → 245+ tests should pass
```

Load the unsigned extension in your own Firefox:

1. `about:debugging#/runtime/this-firefox`
2. **Load Temporary Add-on…** → pick `manifest.json`
3. Visit any page with a textarea (LinkedIn, Gmail, X), test all four entry points:
   - Type `%hello world%` → should auto-fire and replace
   - Press `⌘P P` → should open the global chat
   - Select text on a page → toolbar with `Explain` / `Ask…`
   - Focus an editor → small `%` button bottom-right
4. Open the extension's background console (the **Inspect** link next to the temporary add-on entry) — you should see `[Passpartu bg]` logs. If a request fails, the body of the response from your worker is logged.

If any flow fails, fix and rebuild before submitting.

---

## Phase 4 — Package the .xpi

Firefox add-ons are just zipped folders renamed `.xpi`.

```bash
# Install web-ext (Mozilla's official tool — handles validation + zipping)
npm i -g web-ext

# From project root
web-ext lint            # run Mozilla's validator. Fix any errors.
web-ext build           # produces web-ext-artifacts/passpartu-0.1.0.xpi
```

The lint step often complains about:
- `<all_urls>` in `content_scripts` (we use this — required for Passpartu's "works on every page" promise; AMO accepts with justification in the listing)
- Unused permissions
- Missing icon sizes

Read the warnings and tighten anything that's not load-bearing.

---

## Phase 5 — Submit to AMO

[https://addons.mozilla.org/developers/](https://addons.mozilla.org/developers/) — sign in with a Firefox account.

1. **Submit a New Add-on** → choose **On this site** (AMO listing) for public discovery, or **On your own** for self-distribution.
2. Upload the `.xpi`. AMO does an automated validation pass (~minutes).
3. Fill out the listing:
   - **Name**: Passpartu
   - **Summary** (250 chars): "AI inline. Type `%query%` in any text box and the answer replaces it. Cmd/Ctrl+P P opens a chat anywhere. Works on X, LinkedIn, Gmail, Medium…"
   - **Description**: longer pitch (use README.md as a starting point).
   - **Privacy policy** (REQUIRED — see [Phase 6](#phase-6--privacy-policy)).
   - **Categories**: Productivity, Web Development.
   - **Tags**: ai, gpt, writing, chat.
   - **Screenshots** (at least 1, recommended 3–5): 1280×800.
4. **Notes for reviewers** — tell Mozilla:
   - Why you need `<all_urls>`: "The extension must operate on any text input on any website, since users write across many sites."
   - Why you need `host_permissions` for `*.workers.dev`: "Backend proxy that holds API keys server-side."
   - That keys are NOT bundled. Reviewers may verify by extracting the .xpi.
5. Submit. Manual review takes 1–7 days for a first listing.

---

## Phase 6 — Privacy policy

Mozilla **requires** a privacy policy URL when you collect any user data — even just sending a query to your proxy counts. Put one online (a single Markdown page in a GitHub repo + GitHub Pages works) and link it from the AMO listing.

Minimum content:

> **What we send to our server**
> - The text of the AI request you type (`%query%`, chat messages, selected text).
> - The hostname of the page (e.g. `linkedin.com`) — used to tune the AI's writing style.
> - No URLs, no full page contents, no cookies, no identifiers.
>
> **What we keep**
> - Nothing. The proxy forwards each request to OpenAI / Tavily and discards it. Cloudflare access logs (request count + IP) are retained ~24h for abuse prevention.
>
> **Third parties**
> - OpenAI: receives your AI requests. Subject to OpenAI's data policy.
> - Tavily: receives your search queries when web search is invoked.
>
> **Local storage**
> - Settings (toggles, hotkey) are stored in your browser via the standard extension storage API. Never sent to our server.

---

## Phase 7 — Sign the .xpi for self-hosting (optional, if you skip AMO)

If you want to give the .xpi to friends without going through AMO review:

```bash
# Sign via Mozilla's API (gets you a "self-distributable" .xpi)
web-ext sign \
  --api-key=user:<your-jwt-issuer> \
  --api-secret=<your-jwt-secret> \
  --channel=unlisted \
  --source-dir=.
# → produces a signed .xpi you can host on your own site
```

Get the JWT credentials at [https://addons.mozilla.org/developers/addon/api/key/](https://addons.mozilla.org/developers/addon/api/key/).

Listed (AMO-public) signing happens automatically when AMO approves your submission.

---

## Phase 8 — After launch

- **Monitor Cloudflare Worker dashboard** daily for the first week. Watch the request graph for spikes.
- **Watch the OpenAI usage page** for cost spikes. If usage trends way past your assumptions, you may have a bot or an abuse pattern.
- **Rotate keys monthly** as a default hygiene step. `wrangler secret put OPENAI_API_KEY` overwrites; restart isn't needed — workers pick up new secrets at next request.
- If a key leaks (e.g., from a worker misconfiguration), revoke at the provider's dashboard immediately, then `wrangler secret put` a fresh one.

---

## Quick failure recovery

| Symptom | Likely cause | Fix |
|---|---|---|
| Extension shows "no API key" in popup | Dev mode is on but key field empty | Turn off dev mode in Settings; or paste your key |
| Every request fails with "Failed to fetch" | Worker is down or wrong PROXY_URL | `curl <url>/health` to confirm worker; rebuild with corrected `.env` |
| Extension works for you but not for users | `dist/` not committed and AMO got an old .xpi | Re-`npm run build` and re-submit |
| Bills spiking | No rate limit + abuse | Add Cloudflare rate limiting (Phase 1 step 4); rotate compromised key |
| OpenAI returns 401 | OpenAI revoked the key (it appeared somewhere public) | Generate new key, `wrangler secret put OPENAI_API_KEY` |

---

## Thinking about this for the long run

The proxy approach means **you pay for users' usage**. That's fine for a free product if you have a budget. If you want a sustainable free tier:

1. **Per-user rate limiting in the worker**. Keyed on a UUID the extension generates and stores in extension storage; sent in a header with every request. Combined with Cloudflare KV (free tier: 100k reads/day) you can do "20 requests/day per UUID, then friendly 'come back tomorrow' message".
2. **Optional sign-in for higher limits**. Free tier limited (e.g., 20 req/day); signed-in users get more by attaching a JWT.
3. **Premium tier** with own-key dev mode (already implemented) for power users.

None of this is needed for a launch — but it's the natural next step once usage goes up.
