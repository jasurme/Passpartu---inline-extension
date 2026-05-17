# Passpartu proxy

Cloudflare Worker that holds the OpenAI / Anthropic / Tavily API keys so they
never ship in the extension bundle. The extension's background script POSTs
to this worker; the worker forwards to the upstream API with our key.

## One-time setup

```bash
# 1. Install wrangler (Cloudflare's CLI). Free Cloudflare account works.
npm i -g wrangler

# 2. Log in
wrangler login

# 3. From this directory:
cd proxy

# 4. Set the secrets (paste your real keys when prompted)
wrangler secret put OPENAI_API_KEY
wrangler secret put TAVILY_API_KEY
wrangler secret put ANTHROPIC_API_KEY    # optional

# 5. Deploy
wrangler deploy
```

The deploy command prints a URL like `https://passpartu-api.<your-sub>.workers.dev`.
Copy it — you'll set `PROXY_URL` to that value in the extension's `.env`.

## Verify

```bash
curl https://passpartu-api.<your-sub>.workers.dev/health
# → ok
```

## Rate limiting (recommended)

The worker has no built-in rate limit. Add one via Cloudflare's dashboard:

1. Cloudflare dashboard → your domain (workers.dev counts) → **Security → WAF → Rate limiting rules**
2. Create rule:
   - **Name**: passpartu-rate-limit
   - **If incoming requests match**: hostname equals your worker hostname
   - **Then**: rate limit
   - **Requests**: 60
   - **Period**: 1 minute
   - **Action**: block for 10 minutes

Free tier on workers.dev gets 100,000 requests/day. The above limit caps any
single IP at ~86k/day, so you can't be one-IP-DDoS'd to bankruptcy.

## Cost ceiling for OpenAI

The Worker doesn't enforce LLM cost — set a hard limit on the OpenAI account:

1. https://platform.openai.com/account/limits
2. **Usage limits → Set monthly budget**: e.g., $20/month
3. **Set a soft cap warning** at $10 so you get an email before the hard cap.

If you hit the cap, the Worker returns the OpenAI error verbatim and the
extension shows it to the user. No surprise bills.

## Local development

```bash
cd proxy
wrangler dev
# proxy now runs on http://localhost:8787
```

In the extension's `.env`, set `PROXY_URL=http://localhost:8787`, run
`npm run build` in the project root, and reload the extension. The dev
worker uses the same secrets you set with `wrangler secret put`.

## What lives where (security model)

- **Bundle (extension .xpi)**: nothing sensitive. Just the proxy URL — anyone
  finding it can hit it, but they need a `moz-extension://` / `chrome-extension://`
  Origin header to get past the worker's origin gate. Not a hard security
  boundary, but it stops the laziest scrapers.
- **Cloudflare Worker secrets**: OPENAI/Tavily/Anthropic keys. Cloudflare-only;
  not visible in the dashboard after creation.
- **Cloudflare Rate Limiting**: per-IP requests/min. Stops a single attacker
  from draining your OpenAI budget if they bypass the origin check.
- **OpenAI usage cap**: the absolute ceiling. Even if everything else fails,
  you can't be billed past $X/month.
