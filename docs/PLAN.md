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
- `GET /health` is implemented.
- API key auth is implemented for protected routes.
- `GET /v1/models` is implemented with model aliasing.
- `POST /v1/chat/completions` is implemented for:
  - `openai-compatible` upstreams
  - `workers-ai` provider routing
- `POST /mcp/{server}/invoke` is implemented.
- Zero-cost guardrails are implemented.
- Safe request tracing and structured logging are implemented.
- `.dev.vars.example` exists for local secret configuration.
- `README.md`, `docs/architecture.md`, and `docs/local-test-plan.md` exist and describe the core system.

### [in-progress] In Progress

- Cloudflare deployment readiness still depends on the target account and environment.
- Local workshop flow works and has a documented verification path, but deployment onboarding still needs tightening.
- Documentation is strong, but not yet fully hardened for a live workshop path.

### [in-progress] Next

- Add lightweight automated tests for auth, routing, registry resolution, and zero-cost guardrails.
- Separate local-only setup from deployed-Cloudflare setup more explicitly in docs.
- Add one deterministic happy-path demo flow for Ollama/local upstreams.
- Keep `AGENTS.md`, `PLAN.md`, `README.md`, and `docs/` aligned as implementation evolves.

## Phase Status

### [in-progress] Phase 0: Local and Cloudflare Setup

Status: [in-progress] In progress

Notes:
- Local development with `wrangler dev` is working.
- Cloudflare deployment path is not yet verified end-to-end in this repo state.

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

### [not-started] Phase 11: Testing and Verification

Status: [not-started] Not started

Remaining work:
- add automated tests; manual local verification already exists in `docs/local-test-plan.md`
- test auth logic
- test config parsing
- test guardrails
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

Remaining work:
- make the workshop flow more deterministic.
- separate local-only and deployed-Cloudflare instructions more clearly.

## Suggested Near-Term Build Order

1. Finalize workshop-ready docs.
2. Add lightweight automated tests.
3. Verify Cloudflare deployment path end-to-end.
4. Add one deterministic Ollama demo flow.
5. Add any presentation/demo polish only after the above is stable.

## Initial No-Cost Posture

For the earliest usable version, prefer:

- Cloudflare Workers Free plan
- low request volume
- `ZERO_COST_MODE = true`
- `openai-compatible` as the initial provider
- Workers AI added only after the base flow works
- MCP disabled by default

For low-use experimentation, Workers AI can be enabled later while monitoring Cloudflare free daily usage carefully.

## Definition of First Useful Release

The first meaningful version of this lab should:

- deploy successfully to Cloudflare Workers
- respond on `/health`
- require API key auth
- return aliases from `/v1/models`
- proxy `POST /v1/chat/completions` to one configured upstream
- enforce basic zero-cost guardrails
- emit safe request-level logs

## Risks to Manage Early

- README drifting ahead of implementation
- accidentally enabling paid or non-bounded behavior
- unsafe proxy configuration for upstreams or MCP servers
- logging sensitive data
- overengineering the Worker before the basic request flow works
