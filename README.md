# Edge AI Agent Lab

Cloudflare-native AI model hub that exposes an OpenAI-compatible API for models you host via:
- Cloudflare Workers AI models
- OpenAI-compatible self-hosted backends (vLLM, TGI, Ollama gateway, etc.)

It also includes an MCP bridge endpoint so IDE agents can call tool servers through one edge endpoint.

## What You Get

- `GET /`: public landing page for browser visitors
- `GET /v1/models`: list available model aliases
- `POST /v1/chat/completions`: OpenAI-compatible chat endpoint
- `POST /mcp/{server}/invoke`: JSON-RPC forwarding to configured MCP HTTP servers
- API key auth with `Bearer <token>`
- Zero-cost guardrails enabled by default

## Why This Matters

- One OpenAI-compatible gateway can front multiple model backends.
- Cloudflare Workers lets you enforce auth, routing, and guardrails at the edge.
- Open-model backends stay swappable without changing IDE or client integration.
- Local-first development keeps the project usable before any Cloudflare deployment.
- Zero-cost defaults make experimentation safer for workshops and demos.
- MCP support creates a path to tool-enabled agent workflows behind the same gateway.

## Technology Stack

- **Cloudflare Workers**: edge runtime for the gateway API.
- **Wrangler**: local development and deployment tool for the Worker.
- **Miniflare**: local Worker simulation used by `wrangler dev`.
- **Workers AI**: optional Cloudflare-hosted inference provider.
- **Wrangler vars and secrets**: configuration and secret management model.
- **TypeScript**: implementation language for the Worker.
- **OpenAI-compatible upstreams**: self-hosted model servers such as vLLM, TGI, Ollama gateway, or compatible APIs.
- **MCP HTTP endpoints**: optional tool server targets behind `/mcp/{server}/invoke`.

## Not Yet Implemented

- **D1**: not currently used for tenant or API key storage.
- **KV**: not currently used for distributed config or key management.
- **Durable Objects**: not currently used for rate limiting or quotas.
- **Streaming responses**: `stream=true` is not implemented yet.
- **Automated test suite**: local manual verification exists, but automated tests are still pending.

## Architecture

1. IDE or app calls your Cloudflare Worker URL.
2. Worker validates API key.
3. Worker routes by model alias:
- `workers-ai` provider: runs on Cloudflare Workers AI
- `openai-compatible` provider: forwards to your model host endpoint
4. Optional MCP proxy forwards tool calls to named MCP servers.

Detailed diagram and flow walkthrough:
- [docs/architecture.md](docs/architecture.md)
- [docs/local-test-plan.md](docs/local-test-plan.md)

## Project Structure

- `src/index.ts`: edge gateway logic
- `wrangler.toml`: Cloudflare worker config
- `package.json`: scripts and dependencies
- `AGENTS.md`: repo operating standards for coding agents
- `docs/PLAN.md`: implementation plan and build order

## Setup

Prerequisites:
- Node.js `18+` (Node `20+` recommended)
- Cloudflare account and `wrangler` auth only when you are ready to deploy

### 1. Install dependencies

```bash
npm install
```

### 2. Configure variables

Edit `wrangler.toml`:
- `API_KEYS`: comma-separated API keys
- `DEFAULT_OPENAI_UPSTREAM`: your self-hosted OpenAI-compatible URL (for example `https://my-vllm.example.com/v1`)

For deployed Cloudflare environments, prefer a secret-backed API key instead of relying on `API_KEYS` from `wrangler.toml`.

For local-only secrets with `wrangler dev`, use `.dev.vars`:

1. Copy template:
```powershell
Copy-Item .dev.vars.example .dev.vars
```
Or in bash:
```bash
cp .dev.vars.example .dev.vars
```
2. Fill your local values in `.dev.vars` (never commit this file).

For deployed Cloudflare environments after the Worker exists remotely, set secrets with Wrangler:

```bash
npx wrangler secret put API_KEYS_SECRET
npx wrangler secret put MODEL_REGISTRY_JSON
npx wrangler secret put OPENAI_COMPAT_API_KEY
npx wrangler secret put MCP_SERVERS_JSON
```

Recommended `MODEL_REGISTRY_JSON` example:

```json
{
  "qwen2.5-7b": {
    "provider": "openai-compatible",
    "providerModel": "qwen2.5-7b",
    "baseUrl": "http://127.0.0.1:11434/v1"
  },
  "llama3.1-8b": {
    "provider": "workers-ai",
    "providerModel": "@cf/meta/llama-3.1-8b-instruct"
  }
}
```

### 3. Add Workers AI binding (only if you plan to use Workers AI)

```toml
[ai]
binding = "AI"
```

### 4. Run local dev

```bash
npm run dev
```

Then verify local behavior with:
- [docs/local-test-plan.md](docs/local-test-plan.md)

### 5. Deploy

```bash
npm run deploy
```

## Zero-Cost Mode (Default)

`ZERO_COST_MODE = "true"` is enabled by default and enforces:
- Provider allowlist (`ZERO_COST_ALLOWED_PROVIDERS`, default: `openai-compatible`)
- Max messages per request (`ZERO_COST_MAX_MESSAGES`)
- Max prompt size in characters (`ZERO_COST_MAX_PROMPT_CHARS`)
- Max completion size (`ZERO_COST_MAX_OUTPUT_TOKENS`)
- MCP disabled by default (`ZERO_COST_DISABLE_MCP = "true"`)

### Suggested strict no-cost profile

- Keep `ZERO_COST_ALLOWED_PROVIDERS = "openai-compatible"`
- Keep `ZERO_COST_DISABLE_MCP = "true"`
- Point `DEFAULT_OPENAI_UPSTREAM` to your own hosted OSS models
- Do not add `[ai]` binding unless you intentionally want Workers AI usage

### Optional low-cost relaxed profile

- Set `ZERO_COST_ALLOWED_PROVIDERS = "openai-compatible,workers-ai"`
- Set `ZERO_COST_DISABLE_MCP = "false"` if MCP is required
- Keep token/prompt caps in place

## API Usage

Use your Worker URL and API key.

### Root page

```bash
curl -X GET "https://<your-worker>.workers.dev/"
```

Returns a small public landing page describing the service and which routes require authentication.

The page also includes a simple browser test console where you can manually enter a Bearer token and test:
- `GET /v1/models`
- `POST /v1/chat/completions`

### List models

```bash
curl -X GET "https://<your-worker>.workers.dev/v1/models" \
  -H "Authorization: Bearer dev-local-key"
```

### Chat completions

```bash
curl -X POST "https://<your-worker>.workers.dev/v1/chat/completions" \
  -H "Authorization: Bearer dev-local-key" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "qwen2.5-7b",
    "messages": [
      {"role": "system", "content": "You are concise."},
      {"role": "user", "content": "Explain edge AI in one paragraph."}
    ],
    "max_tokens": 256
  }'
```

### Health

```bash
curl -X GET "https://<your-worker>.workers.dev/health"
```

The response includes `zero_cost_mode` so you can verify the mode quickly.

## Troubleshooting and Safe Debug Logs

This project includes structured troubleshooting logs with request IDs.

What is logged:
- request method and path
- route/provider selection
- upstream status and timing
- guardrail blocks and validation failures
- request completion timing

What is never logged:
- prompt/message content
- auth tokens/API keys
- request payload bodies
- secret values

Useful debugging signals:
- Response header: `x-request-id`
- Error responses include: `reference = <request-id>`
- Wrangler terminal logs include matching `request_id` entries

If you need quieter logs, set in `wrangler.toml`:
- `DEBUG_LOGS = "false"`

With `DEBUG_LOGS = "false"`:
- `warn` and `error` logs still appear
- `info` and `debug` logs are suppressed

## Deployed Auth

- Local development can keep using `API_KEYS = "dev-local-key"` in `wrangler.toml`.
- Deployed Cloudflare environments should use `API_KEYS_SECRET` as a Wrangler secret.
- When `API_KEYS_SECRET` is present, the Worker uses it instead of `API_KEYS`.

## IDE Integration

Any IDE or client that supports an OpenAI-compatible base URL can target your hub:
- Base URL: `https://<your-worker>.workers.dev/v1`
- API key: one of `API_KEYS`
- Model: one of your alias ids from `/v1/models`

## Next Production Upgrades

- Store API keys and per-tenant policy in D1/KV instead of static vars
- Add streaming (`stream=true`) with SSE
- Add per-key rate limits and quotas (Durable Objects)
- Add backend health checks and failover routing
- Add audit logging and cost telemetry
