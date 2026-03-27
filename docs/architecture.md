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
- Audit and cost telemetry.
