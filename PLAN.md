# Edge AI Agent Lab Plan

## Goal

Build a Cloudflare-native edge gateway that:

- exposes an OpenAI-compatible API
- routes requests to Cloudflare Workers AI or OpenAI-compatible backends
- optionally proxies MCP tool calls
- defaults to low-use, cost-controlled operation

This plan assumes the repository is currently in the design/spec stage and will be built out incrementally.

## Guiding Constraints

- Start with the smallest deployable Worker.
- Keep the first usable version compatible with Cloudflare Free usage.
- Prefer simple, auditable TypeScript over heavy abstractions.
- Keep documentation aligned with what is actually implemented.
- Add paid-capable or higher-risk features only after the core gateway is stable.

## Phase 0: Local and Cloudflare Setup

Objective:
Establish the minimum environment needed to develop and deploy a Worker.

Tasks:

- Install Node.js `20+`
- Install or run Wrangler via `npx`
- Authenticate Wrangler with Cloudflare
- Verify access to Workers deployment
- Confirm a working `*.workers.dev` target

Exit criteria:

- `node -v` works
- `npx wrangler --version` works
- `npx wrangler login` succeeds
- a minimal Worker can be deployed

## Phase 1: Repository Scaffold

Objective:
Create the minimum project structure for a Cloudflare Worker codebase.

Tasks:

- add `package.json`
- add `wrangler.toml`
- add `src/index.ts`
- add `.dev.vars.example`
- add `docs/architecture.md`

Exit criteria:

- `npm install` works
- `npm run dev` works
- `npm run deploy` works
- repo structure matches README or README is updated to match reality

## Phase 2: Basic Worker and Health Endpoint

Objective:
Prove the Worker runtime and routing model with the smallest useful endpoint.

Tasks:

- implement request routing in `src/index.ts`
- add `GET /health`
- return JSON health status
- include a basic request ID in responses

Exit criteria:

- local and deployed `/health` returns `200`
- response includes service status information

## Phase 3: Configuration and Validation

Objective:
Centralize environment/config parsing before adding real gateway behavior.

Tasks:

- parse `API_KEYS`
- parse `DEFAULT_OPENAI_UPSTREAM`
- parse zero-cost settings
- validate required config at startup/request boundary
- define shared config types

Exit criteria:

- invalid config fails clearly
- configuration is not duplicated across handlers

## Phase 4: Authentication

Objective:
Protect the gateway before exposing model or proxy routes.

Tasks:

- implement Bearer token auth
- require auth on non-public endpoints
- return consistent `401`/`403` style responses
- avoid logging auth secrets

Exit criteria:

- requests without valid API keys are rejected
- authorized requests continue normally

## Phase 5: Model Registry and `/v1/models`

Objective:
Introduce model aliasing and a client-visible models endpoint.

Tasks:

- define a model registry format
- support registry from env/secret JSON
- validate provider and model definitions
- implement `GET /v1/models`

Exit criteria:

- configured aliases are returned in OpenAI-compatible format
- unknown or invalid model definitions fail safely

## Phase 6: OpenAI-Compatible Upstream Routing

Objective:
Get one real inference path working with the simplest provider adapter.

Tasks:

- implement `openai-compatible` provider adapter
- implement `POST /v1/chat/completions`
- validate input payload shape
- map alias to upstream provider model
- forward request and return normalized response

Exit criteria:

- chat completions work through a configured upstream
- upstream errors are handled cleanly

## Phase 7: Safe Logging and Request Tracing

Objective:
Make the gateway observable without exposing sensitive data.

Tasks:

- generate request IDs
- add structured logs for route, provider, status, and latency
- include `x-request-id` in responses
- suppress prompt content, API keys, and request bodies from logs

Exit criteria:

- logs support troubleshooting
- sensitive input is not logged

## Phase 8: Zero-Cost Guardrails

Objective:
Make low-use and cost control part of the default architecture.

Tasks:

- implement `ZERO_COST_MODE`
- restrict allowed providers
- cap message count
- cap prompt size
- cap output tokens
- disable MCP by default

Exit criteria:

- oversized or disallowed requests are blocked early
- low-cost defaults are enforced by configuration

## Phase 9: Workers AI Provider

Objective:
Add Cloudflare-hosted inference as an optional routed backend.

Tasks:

- add Workers AI binding support
- implement `workers-ai` provider adapter
- map aliases to Workers AI provider model IDs
- verify behavior under low-use free-tier assumptions

Exit criteria:

- configured Workers AI aliases work
- provider selection is explicit and observable

## Phase 10: MCP Proxy

Objective:
Add controlled tool invocation only after auth, routing, and guardrails are stable.

Tasks:

- implement `POST /mcp/{server}/invoke`
- validate configured MCP server targets
- forward JSON-RPC requests
- apply auth and zero-cost policy checks
- disable by default unless explicitly enabled

Exit criteria:

- MCP forwarding works only for configured targets
- unsafe proxy behavior is prevented

## Phase 11: Testing and Verification

Objective:
Add enough test coverage to trust non-trivial behavior.

Tasks:

- test auth logic
- test config parsing
- test guardrails
- test registry/model resolution
- test route behavior and key failure cases

Exit criteria:

- core logic is covered by lightweight automated tests
- critical failures are reproducible locally

## Phase 12: Documentation Alignment

Objective:
Ensure the repo stays truthful and usable as implementation is added.

Tasks:

- update `README.md` to match implemented features
- document env vars and secrets
- document local dev flow
- document deployment flow
- document low-cost and free-tier assumptions

Exit criteria:

- no documented file or feature is misleading
- another engineer can run and deploy the project

## Suggested Build Order

Recommended implementation order:

1. Cloudflare and local setup
2. repo scaffold
3. `/health`
4. config parsing
5. auth
6. `/v1/models`
7. `openai-compatible` chat completions
8. request IDs and safe logs
9. zero-cost guardrails
10. Workers AI provider
11. MCP proxy
12. tests and docs cleanup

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

## Near-Term Next Step

The immediate next step is:

1. install Node.js
2. authenticate Wrangler with Cloudflare
3. scaffold the Worker project in this repository

