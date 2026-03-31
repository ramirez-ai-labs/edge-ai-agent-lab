# Architecture Overview

Edge AI Agent Lab is a Cloudflare Worker gateway that exposes OpenAI-compatible endpoints, routes model calls to configured providers, and optionally forwards MCP JSON-RPC requests.

## Objectives
=======
# Architecture Overview

Edge AI Agent Lab is a Cloudflare Worker gateway that exposes OpenAI-compatible endpoints, routes model requests to configured providers, and optionally forwards MCP JSON-RPC requests.

## API Surface

- `GET /health`
- `GET /v1/models`
- `POST /v1/chat/completions`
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
   - Bearer-token auth on protected routes.
   - Input validation and model alias resolution.
   - Zero-cost guardrail checks.
   - Request ID propagation + safe structured logs.

3. **Provider Adapters**
   - **OpenAI-compatible** adapter for self-hosted endpoints (vLLM/TGI/Ollama gateway/compatible APIs).
   - **Workers AI** adapter for Cloudflare Workers AI model invocation.

4. **MCP Bridge (Optional)**
   - `POST /mcp/{server}/invoke` forwards JSON-RPC only to configured targets.
   - Subject to auth and zero-cost policy checks.

5. **Configuration + Secrets**
   - Env vars and Wrangler secrets define API keys, model registry, upstream credentials, MCP server map, and policy flags.

<<<<<<< ours
=======
## Request Flow (Step-by-Step)

1. Client sends request to the Worker.
2. Worker handles CORS preflight (`OPTIONS`) when present.
3. Worker serves public `/health` for liveness checks.
4. Worker enforces Bearer API key auth on protected endpoints.
5. If zero-cost mode is enabled, Worker enforces:
   - provider allowlist,
   - prompt/message/output limits,
   - optional MCP disable.
6. Worker routes by endpoint:
   - `/v1/models`: returns filtered model aliases,
   - `/v1/chat/completions`: routes to Workers AI or openai-compatible upstream,
   - `/mcp/{server}/invoke`: proxies JSON-RPC to configured MCP server.
7. Worker returns OpenAI-compatible or proxied response with request correlation (`x-request-id`).

>>>>>>> theirs
## Mermaid Diagram

```mermaid
flowchart TD
    A[IDE / App / Agent Client] -->|OpenAI API call| B[Cloudflare Worker Gateway]
    A -->|MCP JSON-RPC call| B

    B --> C{Auth + Zero-Cost Guardrails}
    C -->|Fail| D[4xx Error Response]
    C -->|Pass| E{Route by Endpoint and Model Alias}

    E -->|GET /v1/models| F[Model Registry Resolver]
    F --> G[Provider Filtering]
    G --> H[Model List Response]

    E -->|POST /v1/chat/completions| I{Provider Type}
    I -->|workers-ai| J[Cloudflare Workers AI Binding]
    I -->|openai-compatible| K[Self-Hosted OSS Model Backend]
    J --> L[Normalize to OpenAI Response]
    K --> M[Pass Through Upstream Response]
    L --> N[Client Response]
<<<<<<< ours
    M --> N    
    E -->|POST /mcp/:server/invoke| O[MCP Route Table]
        O --> P[MCP Server HTTP Endpoint]
    P --> Q[MCP Response to Client]
```
## Step-by-Step Flow

1. Client sends request to Worker.
2. Worker allows CORS preflight (`OPTIONS`).
3. Worker exposes public `/health` for liveness checks.
4. Worker enforces Bearer API key on protected endpoints.
5. If zero-cost mode is enabled, Worker enforces:
- provider allowlist,
- prompt and output limits,
- optional MCP disable.
6. Worker routes by endpoint:
- `/v1/models`: returns filtered model aliases,
- `/v1/chat/completions`: routes to Workers AI or openai-compatible upstream,
- `/mcp/{server}/invoke`: proxies JSON-RPC to configured MCP server.
7. Worker returns OpenAI-compatible or proxied response.

## Configuration Layers

- `wrangler.toml` (`[vars]`): non-secret config, limits, flags.

## Request Flow (Step-by-Step)

1. Client sends request to the Worker.
2. Worker handles CORS preflight (`OPTIONS`) when present.
3. Worker serves public `/health` for liveness checks.
4. Worker enforces Bearer API key auth on protected endpoints.
5. If zero-cost mode is enabled, Worker enforces:
   - provider allowlist,
   - prompt/message/output limits,
   - optional MCP disable.
6. Worker routes by endpoint:
   - `/v1/models`: returns filtered model aliases,
   - `/v1/chat/completions`: routes to Workers AI or openai-compatible upstream,
   - `/mcp/{server}/invoke`: proxies JSON-RPC to configured MCP server.
7. Worker returns OpenAI-compatible or proxied response with request correlation.
=======
    M --> N

    E -->|POST /mcp/:server/invoke| O[MCP Route Table]
    O --> P[MCP Server HTTP Endpoint]
    P --> Q[MCP Response to Client]
```

> Note: Mermaid edge labels use `:server` to avoid GitHub parser issues; the actual API route remains `/mcp/{server}/invoke`.
>>>>>>> theirs

## Configuration Layers

- `wrangler.toml` (`[vars]`): non-secret config, flags, and limits.
<<<<<<< ours
>>>>>>> theirs
=======
>>>>>>> theirs
- Wrangler secrets: sensitive values.
  - `MODEL_REGISTRY_JSON`
  - `OPENAI_COMPAT_API_KEY`
  - `MCP_SERVERS_JSON`

<<<<<<< ours
## Zero-Cost Behavior

When `ZERO_COST_MODE = "true"`:
- only allowed providers are exposed via `/v1/models`,
- blocked providers return validation errors on chat requests,
- max request size and max output tokens are enforced,
- MCP can be disabled with `ZERO_COST_DISABLE_MCP = "true"`.

=======
>>>>>>> theirs
## Security and Cost Posture

- Protected endpoints require Bearer authentication.
- Sensitive content (prompts, payload bodies, auth secrets) is excluded from logs.
- Model aliases and MCP targets are validated before forwarding.
- Zero-cost mode defaults to restrictive behavior and can gate paid paths explicitly.

## ASCII Diagram (Fallback)

```text
[IDE/App]
   |
   |  OpenAI or MCP request
   v
[Cloudflare Worker Gateway]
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

<<<<<<< ours
# Architecture Overview

Edge AI Agent Lab is a Cloudflare Worker that exposes an OpenAI-compatible edge API, routes model calls to configured providers, and optionally forwards MCP JSON-RPC tool requests.

## Objectives

- Keep the request path small and auditable.
- Enforce authentication, validation, and cost guardrails at the edge.
- Support both Cloudflare-hosted and self-hosted model backends.
- Keep MCP forwarding explicitly controlled and disabled by default in strict zero-cost mode.

## High-Level Components

1. **Client Layer**
   - IDE agents, apps, CLIs, and services call the Worker endpoint.
   - Uses OpenAI-style endpoints for model listing and chat completions.

2. **Edge Gateway (Cloudflare Worker)**
   - Request entrypoint and route matching.
   - Bearer-token authentication for protected routes.
   - Request validation and model alias resolution.
   - Zero-cost policy enforcement (provider allowlist, size/message/token caps, MCP policy).
   - Request ID generation and safe structured logging.

3. **Provider Adapters**
   - **OpenAI-compatible adapter**: forwards to self-hosted endpoints (vLLM/TGI/Ollama gateway/compatible APIs).
   - **Workers AI adapter**: invokes Cloudflare Workers AI models when enabled.

4. **MCP Bridge (Optional)**
   - `POST /mcp/{server}/invoke` forwards JSON-RPC only to explicitly configured MCP servers.
   - Subject to auth and zero-cost policy checks.

5. **Configuration and Secrets**
   - Env + Wrangler secrets hold API keys, model registry, upstream credentials, MCP config, and policy flags.

## Request Flow (High Level)

1. Client calls Worker endpoint.
2. Worker attaches/generates request ID.
3. Worker authenticates Bearer token (except public routes like `/health`).
4. Worker validates payload and resolves model alias.
5. Worker applies zero-cost guardrails and feature gates.
6. Worker dispatches to provider adapter or MCP bridge.
7. Worker returns normalized response with `x-request-id`.
8. Worker emits safe logs (no prompts, payloads, tokens, or secrets).

## Mermaid Diagram

```mermaid
flowchart TD
    C[Client / IDE / App] --> E[Cloudflare Worker Edge Gateway]

    E --> R{Route}
    R -->|GET /health| H[Health Handler]
    R -->|GET /v1/models| M[Models Handler]
    R -->|POST /v1/chat/completions| CH[Chat Handler]
    R -->|POST /mcp/{server}/invoke| MCP[MCP Invoke Handler]
    R -->|POST /mcp/:server/invoke| MCP[MCP Invoke Handler]

    E --> A[Auth Guard\nBearer Token Validation]
    E --> V[Input Validation\nSchema + Alias Resolution]
    E --> G[Zero-Cost Guardrails\nProvider/Prompt/Token/MCP Limits]
    E --> L[Safe Structured Logging\nrequest_id + status + latency]

    CH --> P{Provider}
    P -->|openai-compatible| OAI[OpenAI-Compatible Upstream\nvLLM / TGI / Ollama Gateway]
    P -->|workers-ai| WAI[Cloudflare Workers AI Binding]

    MCP --> S[Configured MCP Server Allowlist]
    S --> T[MCP HTTP JSON-RPC Target]

    E --> X[x-request-id response header]
```

## Security and Cost Posture

- Protected endpoints require Bearer authentication.
- Sensitive content is excluded from logs.
- Model aliases and MCP targets are validated before forwarding.
- Zero-cost mode defaults to restrictive behavior and can explicitly gate paid paths.

## Planned Evolution

- Streaming support for chat completions.
- Rate limits and quotas per API key.
- Health-aware upstream routing/failover.

=======
>>>>>>> theirs
## Planned Evolution

- Streaming support for chat completions.
- Per-key rate limits and quotas.
- Health-aware upstream failover.
- Audit and cost telemetry.
