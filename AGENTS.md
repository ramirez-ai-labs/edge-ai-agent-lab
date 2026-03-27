# AGENTS.md

## Purpose

This repository defines and will implement **Edge AI Agent Lab**, a Cloudflare-native edge gateway for AI models and MCP tool access.

Primary goals:

- Provide an OpenAI-compatible API surface for routed model inference.
- Support both Cloudflare Workers AI and self-hosted OpenAI-compatible backends.
- Expose a controlled MCP bridge for IDE agents and other clients.
- Default to zero-cost or tightly cost-bounded operation.
- Keep the implementation small, auditable, and production-aware.

This repo should be treated as a reusable edge infrastructure project, not a generic demo app or marketing site.

## Current Repository State

The repository currently contains the project specification in `README.md` and may not yet contain the implementation files described there.

Implications:

- Do not claim a file, endpoint, feature, or deployment path exists unless it is actually present in the repo.
- When adding implementation, keep the README and the codebase aligned in the same change when practical.
- If the README describes planned files that do not exist yet, treat them as intended targets rather than current reality.

## Expected Repo Shape

As the project is built out, the repo will likely center around a structure similar to:

```text
/
├── README.md
├── package.json
├── wrangler.toml
├── .dev.vars.example
├── src/
│   └── index.ts
└── docs/
    ├── AGENTS.md
    ├── PLAN.md
    └── architecture.md
```

Interpretation:

- `src/`: Cloudflare Worker request handling, routing, auth, validation, and provider integration.
- `wrangler.toml`: deployment config, environment variables, bindings, and worker settings.
- `.dev.vars.example`: local development secret template only, never real secrets.
- `docs/`: architecture, deployment notes, and operational guidance.

## Collaborator Profile

Assume the repository owner is:

- an experienced software engineer
- an AI/LLM platform builder
- an infrastructure-minded operator
- security-conscious
- comfortable with Cloudflare, APIs, and backend systems

Implications for how you should assist:

- Do not explain basic web, API, or TypeScript concepts unless asked.
- Prefer precise implementation choices over generic brainstorming.
- Surface operational, cost, and security tradeoffs clearly.
- Treat authentication, validation, failure handling, and observability as first-class concerns.
- Keep recommendations credible for a production-oriented edge service.

## Working Style

When contributing to this repo:

- Be concise, direct, and technically grounded.
- Prefer implementation over extended planning when the next step is clear.
- Keep the codebase lean; avoid unnecessary layers and abstractions.
- Preserve compatibility with Cloudflare Workers runtime constraints.
- Favor simple request flows that are easy to reason about and debug.

## Product Expectations

Changes should reinforce the core product described in `README.md`:

- `GET /v1/models`
- `POST /v1/chat/completions`
- `POST /mcp/{server}/invoke`
- `GET /health`

Supporting concerns should include:

- Bearer token authentication
- model alias routing
- provider selection between Workers AI and OpenAI-compatible backends
- zero-cost guardrails and bounded usage defaults
- safe, structured debug logging without sensitive payload exposure

## Engineering Standards

### General

- Favor clarity over cleverness.
- Use descriptive names for variables, helpers, types, and config fields.
- Keep modules focused and small.
- Add short comments only where the code would otherwise be non-obvious.
- Avoid framework-heavy patterns that do not add clear value in a Worker.

### TypeScript

- Use TypeScript for Worker code and supporting utilities.
- Prefer explicit request/response types for public interfaces and config objects.
- Validate untrusted input at the boundary.
- Keep fetch wrappers, route handlers, and provider adapters straightforward and testable.
- Avoid overusing classes when plain functions and typed objects are sufficient.

### Configuration

- Use environment variables or Wrangler secrets for configuration.
- Keep examples and templates realistic but safe.
- Never hardcode secrets, API keys, or internal endpoints that should be configurable.
- Treat model registry and MCP server config as untrusted input and validate accordingly.

## Security Standards

- Never commit secrets, credentials, or tokens.
- Require authentication on non-public endpoints unless there is a deliberate documented exception.
- Do not log prompts, message bodies, API keys, auth headers, or secret values.
- Validate upstream URLs and MCP target selection carefully to avoid unsafe proxy behavior.
- Keep default behavior restrictive, especially around paid providers and MCP access.
- Flag SSRF, auth bypass, prompt leakage, and cost-escalation risks explicitly when relevant.

## Cost and Safety Standards

- Preserve zero-cost mode as the default posture unless explicitly asked to relax it.
- Prefer safe defaults that minimize accidental paid traffic.
- Keep prompt, message-count, and output-token caps enforceable at the edge.
- Do not enable Workers AI, MCP, or other cost-bearing features by default without clear justification.
- Make any relaxed-cost behavior explicit in config and documentation.

## Reliability and Operations

- Include health visibility and clear error responses for operator use.
- Preserve request correlation via request IDs when implementing logs and errors.
- Prefer deterministic validation and readable failure modes over opaque abstractions.
- Consider timeout handling, upstream failure handling, and malformed backend responses.
- Keep local development and deployment instructions simple and reproducible.

## Testing and Verification

- Add tests for non-trivial parsing, guardrails, auth checks, and routing logic.
- Cover expected behavior and important failure cases.
- Prefer lightweight test setup appropriate for a Worker codebase.
- If tests are not added yet, at minimum validate behavior with focused local checks and document any gaps.

## Documentation Rules

- Keep `README.md` aligned with the actual implementation status.
- Do not document endpoints, files, bindings, or env vars that do not exist yet without clearly marking them as planned.
- When adding config, document required values, defaults, and security implications.
- When adding operational features, include enough detail for another engineer to run and debug the service.

## What To Avoid

- generic SaaS boilerplate unrelated to the edge gateway
- placeholder docs that overstate the repo's maturity
- unnecessary dependencies or layered abstractions
- logging of prompts, request bodies, or secrets
- hidden paid-path defaults
- insecure proxy behavior for MCP or upstream routing
- frontend-heavy additions unless explicitly requested

## Agent Instruction Summary

If you are an AI agent working in this repository:

- Treat this repo as an edge AI gateway project with production-oriented constraints.
- Keep documentation honest about what is implemented versus planned.
- Prioritize security, cost control, and operational clarity.
- Make small, defensible changes that improve correctness and maintainability.
- Prefer simple Cloudflare Worker patterns over elaborate architecture.
