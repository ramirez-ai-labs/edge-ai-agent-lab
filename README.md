# Edge AI Agent Lab

Cloudflare-native AI model hub that exposes an OpenAI-compatible API for models you host via:
- Cloudflare Workers AI models
- OpenAI-compatible self-hosted backends (vLLM, TGI, Ollama gateway, etc.)

It also includes an MCP bridge endpoint so IDE agents can call tool servers through one edge endpoint.

This project is a small, auditable edge gateway that gives users one API surface for multiple model backends while keeping provider credentials, routing, and policy enforcement behind Cloudflare Workers.

## Why This Matters

- One OpenAI-compatible gateway can front multiple model backends.
- Cloudflare Workers lets you enforce auth, routing, and guardrails at the edge.
- Open-model backends stay swappable without changing IDE or client integration.
- Local-first development keeps the project usable before any Cloudflare deployment.
- Zero-cost defaults make experimentation safer for workshops and demos.
- MCP support creates a path to tool-enabled agent workflows behind the same gateway.

## Who This Is For

- builders who want one API for multiple model backends
- teams experimenting with edge-hosted AI gateways on Cloudflare
- IDE and agent workflows that should not manage vendor-specific API keys
- workshop attendees who want a low-cost, Cloudflare-native model hub pattern

## Why Not Just Call Models Directly?

- one base URL instead of one client integration per provider
- model aliases hide provider-specific model IDs and endpoints
- users authenticate once to the gateway instead of managing multiple vendor keys
- provider credentials stay in Cloudflare secrets, not in IDEs or local config
- cost controls and provider allowlists can be enforced before inference
- the same gateway can front Workers AI, OSS backends, and optional premium providers

## What You Get

- `GET /`: public landing page for browser visitors
- browser-based test console for authenticated API checks
- `GET /health`: public health endpoint
- `GET /v1/models`: list available model aliases
- `POST /v1/chat/completions`: OpenAI-compatible chat endpoint
- `GET /mcp/servers`: list configured MCP server aliases
- `POST /mcp/{server}/invoke`: JSON-RPC forwarding to configured MCP HTTP servers
- API key auth with `Bearer <token>`
- Zero-cost guardrails enabled by default
- OpenAI-compatible streaming support for editor and agent clients

## Technology Stack

- **Cloudflare Workers**: edge runtime for the gateway API.
- **Wrangler**: local development and deployment tool for the Worker.
- **Miniflare**: local Worker simulation used by `wrangler dev`.
- **Workers AI**: optional Cloudflare-hosted inference provider.
- **Wrangler vars and secrets**: configuration and secret management model.
- **TypeScript**: implementation language for the Worker.
- **OpenAI-compatible upstreams**: self-hosted model servers such as vLLM, TGI, Ollama gateway, or compatible APIs.
- **MCP HTTP endpoints**: optional tool server targets behind `/mcp/{server}/invoke`.
- **Cloudflare-hosted MCP worker**: optional second Worker that can serve simple remote MCP tools.

## Current State

- local development via `wrangler dev` is working
- deployed Cloudflare Worker is working
- public root page is deployed and browser-friendly
- deployed `/health` is verified
- deployed `/v1/models` is verified
- deployed `POST /v1/chat/completions` is verified with Workers AI
- deployed `GET /mcp/servers` is verified
- deployed MCP proxying to the Cloudflare-native MCP worker is verified
- deployed root page includes a browser test console for authenticated route testing
- deployed auth uses `API_KEYS_SECRET` instead of the local demo key
- deployed root page and `/health` can expose Cloudflare Worker version metadata
- `stream=true` is supported for IDE and agent clients
- `npm test` verifies completion limits using both mocked providers

## Demo Story

1. Open the public root page.
2. Confirm the active Worker version and health status.
3. Enter one Bearer token in the browser test console.
4. List available model aliases from `/v1/models`.
5. Run a chat completion against a Workers AI model.
6. Show that premium aliases such as `openai-4o-mini` are visible but require explicit provider credentials before they can be used.
7. If MCP is enabled, list configured MCP servers and run a basic `tools/list` test.
8. Run a real `tools/call` request such as `time_now` or `echo` through the gateway.

## Architecture Summary

1. IDE or app calls your Cloudflare Worker URL.
2. Worker validates API key.
3. Worker routes by model alias:
- `workers-ai` provider: runs on Cloudflare Workers AI
- `openai-compatible` provider: forwards to your model host endpoint
4. Optional MCP proxy forwards tool calls to named MCP servers.

Detailed diagram and flow walkthrough:
- [docs/architecture.md](docs/architecture.md)
- [docs/local-test-plan.md](docs/local-test-plan.md)

## Current Security Posture

- public routes: `GET /` and `GET /health`
- protected routes: `GET /v1/models`, `POST /v1/chat/completions`, `GET /mcp/servers`, `POST /mcp/{server}/invoke`
- users authenticate to the gateway with a Bearer API key
- provider API keys stay behind the gateway in Cloudflare secrets
- `API_KEYS_SECRET` is used for deployed auth instead of the local demo key
- zero-cost mode and provider allowlists are enforced at the edge
- content moderation and enterprise authz are not treated as solved by default

## What Is Not Implemented Yet

- **D1**: not currently used for tenant or API key storage.
- **KV**: not currently used for distributed config or key management.
- **Durable Objects**: not currently used for rate limiting or quotas.
- **Broader automated coverage**: chat-limit tests are in place. Additional auth, registry, and MCP tests are planned.
- **Explicit content moderation layer**: provider access is working, but a dedicated safety enforcement layer is not implemented yet.
- **Enterprise authn/authz layer**: current auth is a simple API key pattern, not a full IAM or policy platform.

## Project Structure

- `src/index.ts`: edge gateway logic
- `src/mcp-server.ts`: small Cloudflare-native MCP server
- `wrangler.toml`: Cloudflare worker config
- `wrangler.mcp.toml`: MCP worker config
- `package.json`: scripts and dependencies
- `AGENTS.md`: repo operating standards for coding agents
- `docs/PLAN.md`: implementation plan and build order

## Try It

### Browser

- Open `https://<your-worker>.workers.dev/`
- Enter a Bearer token once
- Click `Test /v1/models`
- Select a model and click `Test /v1/chat/completions`
- If MCP is enabled, click `Test /mcp/servers`, then `Test tools/list`, then `Test tools/call`

### API

```bash
curl -X GET "https://<your-worker>.workers.dev/v1/models" \
  -H "Authorization: Bearer <your-api-key>"
```

```bash
curl -X POST "https://<your-worker>.workers.dev/v1/chat/completions" \
  -H "Authorization: Bearer <your-api-key>" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "llama3.1-8b",
    "messages": [
      {"role": "system", "content": "You are concise."},
      {"role": "user", "content": "Explain edge AI in one paragraph."}
    ],
    "max_tokens": 256
  }'
```

### Local Verification

- Run `npm test` with Node.js 22.18+ to verify chat limits using mocked providers.
- See [docs/local-test-plan.md](docs/local-test-plan.md) for manual checks.

## Setup And Deployment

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
- `ZERO_COST_ALLOWED_PROVIDERS`: provider allowlist for zero-cost mode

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

Recommended local `MODEL_REGISTRY_JSON` example:

```json
{
  "qwen2.5-coder-32b": {
    "provider": "openai-compatible",
    "providerModel": "qwen2.5-coder-32b",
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

This repository already includes the `AI` binding in `wrangler.toml` because the deployed Workers AI path has been verified.

The repository also includes a Cloudflare version metadata binding so the UI and `/health` can show which deployed Worker version is currently serving traffic.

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

### 6. Configure deployed Cloudflare secrets

For the deployed Worker, set production secrets with Wrangler:

```bash
npx wrangler secret put API_KEYS_SECRET
npx wrangler secret put MODEL_REGISTRY_JSON
npx wrangler secret put OPENAI_COMPAT_API_KEY
npx wrangler secret put MCP_SERVERS_JSON
```

Example deployed `MODEL_REGISTRY_JSON` for Workers AI:

```json
{
  "llama3.1-8b": {
    "provider": "workers-ai",
    "providerModel": "@cf/meta/llama-3.1-8b-instruct"
  }
}
```

Built-in starter aliases also include:
- `llama3.1-8b`
- `qwen2.5-coder-32b`
- `openai-4o-mini`

`openai-4o-mini` is included as a premium-provider example. It appears in the model list, but it is not usable until `OPENAI_COMPAT_API_KEY` is configured.

### 7. Verify deployed Cloudflare behavior

- open `https://<your-worker>.workers.dev/` for the public landing page
- open `https://<your-worker>.workers.dev/health` for the public health check
- use the browser test console or an API client for protected routes
- check the version stamp on `/` or the `version` object in `/health` to confirm which deployment is active

If you want to enable the built-in `openai-4o-mini` alias later, add a real OpenAI API key to:

```bash
npx wrangler secret put OPENAI_COMPAT_API_KEY
```

Until that secret is present, the gateway returns a clear enablement message if `openai-4o-mini` is called.

To enable MCP routes later, configure `MCP_SERVERS_JSON` with explicit named targets:

```json
{
  "utility": {
    "url": "https://edge-ai-agent-lab-mcp.<your-subdomain>.workers.dev/mcp",
    "authToken": "optional-upstream-token"
  }
}
```

Then set:
- `ZERO_COST_DISABLE_MCP = "false"`

This repository includes a small Cloudflare-native MCP server in `src/mcp-server.ts`.
It supports:
- `tools/list`
- `tools/call`
- `ping`
- `initialize`

Built-in MCP tools:
- `time_now`
- `echo`
- `worker_info`

The browser test console supports both:
- `tools/list`
- `tools/call`

To run it locally:

```bash
npm run dev:mcp
```

To deploy it:

```bash
npm run deploy:mcp
```

If you set a shared Bearer token on the MCP worker, store it as `MCP_SHARED_TOKEN` on that worker and use the same value as `authToken` in `MCP_SERVERS_JSON`.

## Zero-Cost Mode (Default)

`ZERO_COST_MODE = "true"` is enabled by default and enforces:
- Provider allowlist (`ZERO_COST_ALLOWED_PROVIDERS`)
- Max messages per request (`ZERO_COST_MAX_MESSAGES`)
- Max prompt size in characters (`ZERO_COST_MAX_PROMPT_CHARS`)
- Max completion size (`ZERO_COST_MAX_OUTPUT_TOKENS`). The gateway sends this limit when both token fields are omitted and requires positive integers for both token fields and rejects values above the cap. The code fallback is 512 tokens. The checked-in Wrangler configuration sets 4,096.
- MCP policy gating via `ZERO_COST_DISABLE_MCP`

### Suggested strict no-cost profile

- Keep `ZERO_COST_ALLOWED_PROVIDERS = "openai-compatible"`
- Set `ZERO_COST_DISABLE_MCP = "true"` if you want the strictest no-cost profile with MCP off
- Point `DEFAULT_OPENAI_UPSTREAM` to your own hosted OSS models
- Do not add `[ai]` binding unless you intentionally want Workers AI usage

### Optional low-cost relaxed profile

- Set `ZERO_COST_ALLOWED_PROVIDERS = "openai-compatible,workers-ai"`
- Set `ZERO_COST_DISABLE_MCP = "false"` if MCP is required
- Keep token/prompt caps in place

Current repo note:
- the committed `wrangler.toml` is using the relaxed allowlist `openai-compatible,workers-ai` because the deployed Workers AI path has already been tested successfully
- the committed `wrangler.toml` currently has `ZERO_COST_DISABLE_MCP = "false"` because the deployed MCP discovery and proxy flow have been verified
- the built-in `openai-4o-mini` alias is visible as a premium-provider example, but it remains disabled until `OPENAI_COMPAT_API_KEY` is configured

## Content Safety Note

- Workers AI provides hosted model inference, but this repository should not be treated as having enterprise-grade content moderation by default.
- If you need stronger controls for NSFW, harmful, or offensive content, add an explicit safety layer such as:
- in-worker prompt and response policy checks
- Cloudflare AI Gateway Guardrails
- provider-specific moderation controls

This repository currently focuses on gateway routing, auth, cost controls, and safe operational defaults. Content moderation hardening is a separate concern and should be implemented deliberately if required.

## Root Page And Health

- `GET /` returns a public landing page with:
- active Worker version stamp
- shared Bearer token field
- browser test controls for `/v1/models`, `/v1/chat/completions`, `/mcp/servers`, `tools/list`, and `tools/call`
- `GET /health` returns:
- service status
- `zero_cost_mode`
- version metadata when available

## Streaming Support

- `POST /v1/chat/completions` supports `stream=true`
- this is important for IDE and agent clients such as Cline
- Workers AI streaming and OpenAI-compatible upstream SSE pass-through are both supported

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
- The old demo key should not be relied on for deployed access.

## Authentication Note

- The current `Authorization: Bearer <token>` flow is a simple API key pattern suitable for local development, demos, and early platform validation.
- This repository should not be treated as having a full enterprise authentication or authorization layer by default.
- If you need enterprise-grade access control, add explicit identity and policy layers such as:
- per-user or per-service API keys with rotation and revocation
- D1 or KV-backed key management
- per-model or per-provider authorization rules
- stronger identity integration such as SSO, OIDC, or gateway-managed service identities

This repository currently focuses on a small, auditable gateway surface. Enterprise authn/authz hardening is a separate concern and should be implemented deliberately if required.

## Premium Provider Note

- The repository includes `openai-4o-mini` as a built-in example of a paid upstream model alias.
- This does not create OpenAI cost by itself.
- The alias only becomes usable after you explicitly add `OPENAI_COMPAT_API_KEY`.
- Until then, requests to that alias return a clear message that the provider API key must be configured first.

## IDE Integration

Any IDE or client that supports an OpenAI-compatible base URL can target your hub:
- Base URL: `https://<your-worker>.workers.dev/v1`
- API key: the deployed secret-backed API key
- Model: one of your alias ids from `/v1/models`

## Next Production Upgrades

- Store API keys and per-tenant policy in D1/KV instead of static vars
- Add per-key rate limits and quotas (Durable Objects)
- Add backend health checks and failover routing
- Add audit logging and cost telemetry
