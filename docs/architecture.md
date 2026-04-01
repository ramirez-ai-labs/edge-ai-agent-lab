# Architecture Overview

Edge AI Agent Lab is a Cloudflare Worker gateway that exposes OpenAI-compatible endpoints, routes model requests to configured providers, and optionally forwards MCP JSON-RPC requests.

## API Surface

- `GET /`
- `GET /health`
- `GET /v1/models`
- `POST /v1/chat/completions`
- `GET /mcp/servers`
- `POST /mcp/{server}/invoke` (optional / policy-gated)

## Design Objectives

- Keep the request path small, auditable, and production-friendly.
- Enforce auth, validation, and cost/safety guardrails at the edge.
- Support both Cloudflare-hosted inference and self-hosted OpenAI-compatible backends.
- Keep MCP forwarding explicit, allowlisted, and easy to disable.

## High-Level Components

1. **Client Layer**
   - IDE agents, apps, CLIs, and services call the Worker URL.
   - Uses OpenAI-style routes for model listing and chat completions.

2. **Edge Gateway (Cloudflare Worker)**
   - Route matching and request lifecycle handling.
   - Public landing page for browser visitors.
   - Bearer-token auth on protected routes.
   - Input validation and model alias resolution.
   - Zero-cost guardrail checks.
   - Request ID propagation and safe structured logs.
   - Browser test console for manually exercising protected routes.

3. **Provider Adapters**
   - **OpenAI-compatible** adapter for self-hosted endpoints such as vLLM, TGI, Ollama gateway, or other compatible APIs.
   - **Workers AI** adapter for Cloudflare Workers AI model invocation.

4. **MCP Bridge (Optional)**
   - `POST /mcp/{server}/invoke` forwards JSON-RPC only to configured targets.
   - Subject to auth and zero-cost policy checks.
   - Can proxy to a second Cloudflare Worker that acts as a remote MCP server.

5. **Configuration and Secrets**
   - Env vars and Wrangler secrets define API keys, model registry, upstream credentials, MCP server map, and policy flags.
   - A second Wrangler config can deploy a standalone MCP server Worker.

## Request Flow

1. Client sends request to the Worker.
2. Worker handles CORS preflight (`OPTIONS`) when present.
3. Worker serves public `/` and `/health`.
4. Worker enforces Bearer API key auth on protected endpoints.
5. If zero-cost mode is enabled, Worker enforces:
   - provider allowlist,
   - prompt, message, and output limits,
   - optional MCP disable.
6. Worker routes by endpoint:
   - `/v1/models`: returns filtered model aliases,
   - `/v1/chat/completions`: routes to Workers AI or openai-compatible upstream, including streaming requests,
   - `/mcp/servers`: returns configured MCP server aliases,
   - `/mcp/{server}/invoke`: proxies JSON-RPC to configured MCP server.
7. Worker returns OpenAI-compatible or proxied response with request correlation via `x-request-id`.

## Mermaid Diagram

```mermaid
flowchart TD
    A[IDE / App / Agent Client] -->|OpenAI API call| B[Cloudflare Worker Gateway]
    A -->|MCP JSON-RPC call| B

    B --> C{Auth + Zero-Cost Guardrails}
    C -->|Fail| D[4xx Error Response]
    C -->|Pass| E{Route by Endpoint and Model Alias}

    E -->|GET /| R[Public Landing Page plus Browser Test Console]
    E -->|GET /health| S[Public Health Response]

    E -->|GET /v1/models| F[Model Registry Resolver]
    F --> G[Provider Filtering]
    G --> H[Model List Response]

    E -->|GET /mcp/servers| T[MCP Route Table]
    T --> U[MCP Server List Response]

    E -->|POST /v1/chat/completions| I{Provider Type}
    I -->|workers-ai| J[Cloudflare Workers AI Binding]
    I -->|openai-compatible| K[Self-Hosted OSS Model Backend]
    J --> L[Normalize to OpenAI Response]
    K --> M[Pass Through Upstream Response]
    L --> N[Client Response]
    M --> N

    E -->|POST /mcp/:server/invoke| O[MCP Route Table]
    O --> P[MCP Server HTTP Endpoint]
    P --> Q[MCP Response to Client]
```

> Note: Mermaid edge labels use `:server` to avoid parser issues in some renderers. The actual API route remains `/mcp/{server}/invoke`.

## Configuration Layers

- `wrangler.toml` (`[vars]`): non-secret config, flags, and limits.
- Wrangler secrets: sensitive values.
  - `API_KEYS_SECRET`
  - `MODEL_REGISTRY_JSON`
  - `OPENAI_COMPAT_API_KEY`
  - `MCP_SERVERS_JSON`

## Security and Cost Posture

- `GET /` and `GET /health` are intentionally public.
- Protected endpoints require Bearer authentication.
- Deployed auth should prefer `API_KEYS_SECRET` over local demo keys from `wrangler.toml`.
- Current Bearer-token auth is a simple API key pattern, not a full enterprise authentication and authorization system.
- Sensitive content such as prompts, payload bodies, auth headers, and secret values is excluded from logs.
- Model aliases and MCP targets are validated before forwarding.
- Zero-cost mode defaults to restrictive behavior and can explicitly gate higher-cost paths.
- Hosted inference should not be assumed to provide full application-level moderation by default; stricter content-safety controls need an explicit moderation or guardrails layer.

## ASCII Diagram

```text
[IDE/App]
   |
   |  OpenAI or MCP request
   v
[Cloudflare Worker Gateway]
   |
   +--> / -----------------> [Public landing page + browser test console]
   |
   +--> /health -----------> [Public health response]
   |
   +--> [Auth + Zero-Cost Checks] --fail--> [4xx]
   |
   +--> /v1/models --------> [Model Registry + Filter] -----> [Model list]
   |
   +--> /v1/chat/completions
   |         |
   |         +--> workers-ai ---------> [Workers AI] --------> [OpenAI-shaped response]
   |         |
   |         +--> openai-compatible --> [vLLM/TGI/Ollama] ---> [Upstream response]
   |
   +--> /mcp/{server}/invoke --> [MCP route] --> [MCP server] --> [MCP response]
```

## First MCP Deployment Shape

This repository can use a second Cloudflare Worker as a minimal remote MCP server.

- Main gateway Worker:
  - `src/index.ts`
  - `wrangler.toml`
- MCP server Worker:
  - `src/mcp-server.ts`
  - `wrangler.mcp.toml`

The gateway then proxies named MCP calls to the deployed MCP Worker through `MCP_SERVERS_JSON`.

## Planned Evolution

- Per-key rate limits and quotas.
- Health-aware upstream failover.
- Audit and cost telemetry.
