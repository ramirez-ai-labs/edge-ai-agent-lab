# Architecture Diagram

This page shows how requests flow through the Cloudflare-native model hub.

## Visual Flow (Mermaid)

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
    M --> N

    E -->|POST /mcp/{server}/invoke| O[MCP Route Table]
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
- Wrangler secrets: sensitive values.
  - `MODEL_REGISTRY_JSON`
  - `OPENAI_COMPAT_API_KEY`
  - `MCP_SERVERS_JSON`

## Zero-Cost Behavior

When `ZERO_COST_MODE = "true"`:
- only allowed providers are exposed via `/v1/models`,
- blocked providers return validation errors on chat requests,
- max request size and max output tokens are enforced,
- MCP can be disabled with `ZERO_COST_DISABLE_MCP = "true"`.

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