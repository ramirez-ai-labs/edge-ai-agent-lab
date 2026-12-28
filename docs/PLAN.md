# Edge AI Agent Lab Plan

## Goal

Build a Cloudflare-native edge gateway that:

- exposes an OpenAI-compatible API
- routes requests to Cloudflare Workers AI or OpenAI-compatible backends
- optionally proxies MCP tool calls
- defaults to low-use, cost-controlled operation

This file is a status-aware roadmap for the current repository state.

## Guiding Constraints

- Start with the smallest deployable Worker.
- Keep the first usable version compatible with Cloudflare Free usage.
- Prefer simple, auditable TypeScript over heavy abstractions.
- Keep documentation aligned with what is actually implemented.
- Add paid-capable or higher-risk features only after the core gateway is stable.

## Status Legend

- `[done]` completed
- `[in-progress]` in progress
- `[not-started]` not started

## Current Status

### [done] Completed

- Repository scaffold is in place.
- Worker entrypoint exists in `src/index.ts`.
- Public `GET /` landing page exists.
- `GET /health` is implemented.
- API key auth is implemented for protected routes.
- `GET /v1/models` is implemented with model aliasing.
- `POST /v1/chat/completions` is implemented for:
  - `openai-compatible` upstreams
  - `workers-ai` provider routing
  - streaming requests
- `POST /mcp/{server}/invoke` is implemented.
- `GET /mcp/servers` is implemented for MCP discovery.
- A first Cloudflare-native MCP server worker exists in `src/mcp-server.ts`.
- Zero-cost guardrails apply completion defaults and validate both supported token-limit fields. Mocked tests cover both provider paths.
- Safe request tracing and structured logging are implemented.
- `.dev.vars.example` exists for local secret configuration.
- `README.md`, `docs/architecture.md`, and `docs/local-test-plan.md` exist and describe the core system.
- Browser test console exists on the root page for authenticated API checks.
- Cloudflare deployment has been verified end-to-end with Workers AI.
- Deployed secret-backed auth via `API_KEYS_SECRET` has been verified.

### [in-progress] In Progress

- Local workshop flow works and has a documented verification path.
- Cloudflare deployment flow works, but deployment docs can still be tightened into a shorter checklist.
- Documentation is strong, but not yet fully hardened for a live workshop path.

### [in-progress] Next

- Finish one real IDE integration path against the OpenAI-compatible `/v1` endpoint.
- Document one deterministic editor connection flow before expanding the platform surface further.
- Tighten MCP deployment and demo documentation now that the gateway and Cloudflare-native MCP worker are working end-to-end.
- Extend automated coverage to auth, registry resolution, and MCP routing.
- Add one deterministic happy-path demo flow for Ollama/local upstreams.
- Add a short Cloudflare deployment checklist for workshop use.
- Keep `AGENTS.md`, `PLAN.md`, `README.md`, and `docs/` aligned as implementation evolves.

## Phase Status

### [in-progress] Phase 0: Local and Cloudflare Setup

Status: [in-progress] In progress

Notes:
- Local development with `wrangler dev` is working.
- Cloudflare deployment path has been verified end-to-end with Workers AI.
- Deployed secret-backed auth has been verified.
- Remaining work is workshop hardening, not first deployment proof.

### [done] Phase 1: Repository Scaffold

Status: [done] Completed

Exit criteria met:
- `package.json`, `wrangler.toml`, `src/index.ts`, `.dev.vars.example`, and `docs/architecture.md` exist.
- `npm install` works.
- `npm run dev` works locally.

### [done] Phase 2: Basic Worker and Health Endpoint

Status: [done] Completed

Exit criteria met:
- `GET /health` returns `200`.
- response includes service status information.

### [done] Phase 3: Configuration and Validation

Status: [done] Completed

Exit criteria met:
- gateway parses core settings from env/config.
- invalid or missing runtime configuration fails clearly at request boundaries.

### [done] Phase 4: Authentication

Status: [done] Completed

Exit criteria met:
- requests without valid API keys are rejected.
- authorized requests continue normally.

### [done] Phase 5: Model Registry and `/v1/models`

Status: [done] Completed

Exit criteria met:
- configured aliases are returned in OpenAI-compatible format.
- unknown models fail safely.

### [done] Phase 6: OpenAI-Compatible Upstream Routing

Status: [done] Completed

Exit criteria met:
- chat requests route through a configured upstream.
- alias-to-provider-model mapping is implemented.
- upstream errors are handled cleanly.

### [done] Phase 7: Safe Logging and Request Tracing

Status: [done] Completed

Exit criteria met:
- request IDs are generated and returned.
- structured logs support troubleshooting.
- prompt text, request bodies, secrets, and auth tokens are not logged.

### [done] Phase 8: Zero-Cost Guardrails

Status: [done] Completed

Exit criteria met:
- oversized or disallowed requests are blocked early.
- low-cost defaults are enforced by configuration.

### [done] Phase 9: Workers AI Provider

Status: [done] Completed

Exit criteria met:
- Workers AI routing support exists in the gateway.
- provider selection is explicit and observable.

### [done] Phase 10: MCP Proxy

Status: [done] Completed

Exit criteria met:
- configured MCP routes can be proxied.
- zero-cost defaults block MCP unless explicitly enabled.

### [in-progress] Phase 11: Testing and Verification

Status: [in-progress] Chat-limit tests are available with `npm test`. See [manual verification](local-test-plan.md) for end-to-end checks.

Remaining work:
- test auth logic
- test config parsing
- test provider allowlists and the remaining guardrails
- test registry/model resolution
- test route behavior and key failure cases

### [in-progress] Phase 12: Documentation Alignment

Status: [in-progress] In progress

What is done:
- core architecture and setup docs exist.
- local `.dev.vars` workflow is documented.
- local verification steps are documented.
- Wrangler local-dev menu behavior and expected browser noise are documented.
- zero-cost behavior is documented.
- deployed Workers AI verification is documented.
- public root page and browser test console are documented.
- secret-backed deployed auth is documented.

Remaining work:
- make the workshop flow more deterministic.
- add a short Cloudflare deployment checklist.
- document the IDE `/v1` integration path more cleanly.
- document the deployed MCP worker and gateway MCP flow more explicitly.

## Suggested Near-Term Build Order

1. Finalize one IDE integration path against `/v1`.
2. Document that editor flow clearly and make it repeatable.
3. Add a short Cloudflare deployment checklist.
4. Extend the existing automated test suite.
5. Tighten the MCP deployment and demo path.
6. Add one deterministic Ollama demo flow.
7. Add any presentation/demo polish only after the above is stable.

## Initial No-Cost Posture

For the earliest usable version, prefer:

- Cloudflare Workers Free plan
- low request volume
- `ZERO_COST_MODE = true`
- `openai-compatible` as the strictest default provider
- Workers AI can be enabled in a relaxed low-cost profile and has now been verified in deployment
- MCP enabled only when explicitly configured and acceptable for the current cost posture

For low-use experimentation, Workers AI can be enabled later while monitoring Cloudflare free daily usage carefully.

## Definition of First Useful Release

The first meaningful version of this lab should:

- deploy successfully to Cloudflare Workers
- serve a public root landing page and `/health`
- respond on `/health`
- require API key auth
- return aliases from `/v1/models`
- proxy `POST /v1/chat/completions` to one configured provider
- enforce basic zero-cost guardrails
- emit safe request-level logs

The next meaningful release after that should:

- connect a real editor or agent client to the `/v1` endpoint
- prove one stable IDE workflow against the gateway
- then harden the existing MCP-backed tool access around a more meaningful first non-demo tool

## Risks to Manage Early

- README drifting ahead of implementation
- accidentally enabling paid or non-bounded behavior
- unsafe proxy configuration for upstreams or MCP servers
- logging sensitive data
- overengineering the Worker before the basic request flow works
