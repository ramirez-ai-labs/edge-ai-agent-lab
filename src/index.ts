export interface Env {
  AI?: {
    run: (model: string, input: unknown) => Promise<unknown>;
  };

  CF_VERSION_METADATA?: {
    id?: string;
    tag?: string;
    timestamp?: string;
  };

  // Public/non-secret vars from wrangler.toml
  API_KEYS?: string;
  API_KEYS_SECRET?: string;
  DEFAULT_OPENAI_UPSTREAM?: string;

  // Secret vars set with: npx wrangler secret put ...
  MODEL_REGISTRY_JSON?: string;
  OPENAI_COMPAT_API_KEY?: string;
  MCP_SERVERS_JSON?: string;

  // Zero-cost mode controls
  ZERO_COST_MODE?: string;
  ZERO_COST_ALLOWED_PROVIDERS?: string;
  ZERO_COST_MAX_MESSAGES?: string;
  ZERO_COST_MAX_PROMPT_CHARS?: string;
  ZERO_COST_MAX_OUTPUT_TOKENS?: string;
  ZERO_COST_DISABLE_MCP?: string;

  // Debug logging controls
  DEBUG_LOGS?: string;
}

type ProviderType = "workers-ai" | "openai-compatible";
type LogLevel = "info" | "warn" | "error" | "debug";

interface RequestContext {
  requestId: string;
  method: string;
  path: string;
  startMs: number;
}

interface VersionInfo {
  id: string | null;
  tag: string | null;
  timestamp: string | null;
}

interface ModelConfig {
  // Which backend family to use
  provider: ProviderType;

  // Actual provider model id (can differ from public alias)
  providerModel: string;

  // Optional per-model upstream override
  baseUrl?: string;

  // Optional per-model API key override
  apiKey?: string;

  // Optional secret name required before this model can be used.
  // Useful for showing premium/provider-backed aliases in the catalog
  // without pretending they are enabled before credentials are configured.
  requiredApiKeyEnv?: string;
}

interface OpenAIChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
}

interface OpenAIChatRequest {
  model: string;
  messages: OpenAIChatMessage[];
  temperature?: number;
  max_tokens?: number;
  max_completion_tokens?: number;
  stream?: boolean;
  [key: string]: unknown;
}

// Built-in starter aliases.
// In strict zero-cost mode these are hidden by default because they are workers-ai provider models.
const DEFAULT_MODELS: Record<string, ModelConfig> = {
  "llama3.1-8b": {
    provider: "workers-ai",
    providerModel: "@cf/meta/llama-3.1-8b-instruct"
  },
  "qwen2.5-coder-32b": {
    provider: "workers-ai",
    providerModel: "@cf/qwen/qwen2.5-coder-32b-instruct"
  },
  "openai-4o-mini": {
    provider: "openai-compatible",
    providerModel: "gpt-4o-mini",
    baseUrl: "https://api.openai.com/v1",
    requiredApiKeyEnv: "OPENAI_COMPAT_API_KEY"
  }
};

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Authorization,Content-Type"
};

/*
Gateway Overview
1) Route request
2) Enforce auth (except /health)
3) Enforce zero-cost policy
4) Route to provider (Workers AI or OpenAI-compatible upstream)
5) Return OpenAI-compatible response shape

Security note on logging:
- We log metadata only (route, model alias, status, duration, provider)
- We do NOT log prompt text, message payloads, API keys, or auth headers

Endpoints
- GET  /health
- GET  /v1/models
- GET  /mcp/servers
- POST /v1/chat/completions
- POST /mcp/{server}/invoke
*/
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const context: RequestContext = {
      requestId: getRequestId(request),
      method: request.method,
      path: url.pathname,
      startMs: Date.now()
    };

    logEvent(env, "info", context, "request.received", {
      has_auth_header: request.headers.has("authorization")
    });

    let response: Response;

    try {
      // CORS preflight support
      if (request.method === "OPTIONS") {
        response = new Response(null, { status: 204, headers: corsHeaders });
        return withRequestId(response, context.requestId);
      }

      const zeroCostMode = isZeroCostMode(env);

      // Public root page for browser visitors and workshop/demo readability.
      if (request.method === "GET" && url.pathname === "/") {
        response = htmlResponse(buildHomePage(zeroCostMode, readVersionInfo(env)), 200);
        return withRequestId(response, context.requestId);
      }

      // Health is intentionally public so operators can verify liveness quickly.
      if (request.method === "GET" && url.pathname === "/health") {
        response = jsonResponse(
          {
            ok: true,
            service: "edge-ai-agent-lab",
            zero_cost_mode: zeroCostMode,
            version: readVersionInfo(env)
          },
          200
        );
        return withRequestId(response, context.requestId);
      }

      // Everything else requires Bearer token auth.
      if (!isAuthorized(request, env)) {
        logEvent(env, "warn", context, "auth.denied");
        response = jsonResponse({ error: "Unauthorized" }, 401);
        return withRequestId(response, context.requestId);
      }

      // OpenAI-compatible model list.
      // In zero-cost mode we hide disallowed providers so clients only see usable aliases.
      if (request.method === "GET" && url.pathname === "/v1/models") {
        const registry = resolveModelRegistry(env);
        const visibleRegistry = filterRegistryForMode(registry, env);

        logEvent(env, "info", context, "models.list", {
          total_models: Object.keys(registry).length,
          visible_models: Object.keys(visibleRegistry).length,
          zero_cost_mode: zeroCostMode
        });

        response = jsonResponse({ object: "list", data: toModelList(visibleRegistry) }, 200);
        return withRequestId(response, context.requestId);
      }

      if (request.method === "GET" && url.pathname === "/mcp/servers") {
        const routeTable = resolveMcpRouteTable(env);
        const serverNames = Object.keys(routeTable).sort();

        logEvent(env, "info", context, "mcp.server_list", {
          configured_servers: serverNames.length,
          zero_cost_mode: zeroCostMode
        });

        response = jsonResponse({
          object: "list",
          data: serverNames.map((name) => ({
            id: name,
            object: "mcp.server"
          }))
        }, 200);
        return withRequestId(response, context.requestId);
      }

      // OpenAI-compatible chat completion endpoint.
      if (request.method === "POST" && url.pathname === "/v1/chat/completions") {
        response = await handleChatCompletions(request, env, context);
        return withRequestId(response, context.requestId);
      }

      // MCP proxy endpoint. Disabled by default in zero-cost mode.
      if (request.method === "POST" && url.pathname.startsWith("/mcp/")) {
        if (zeroCostMode && readBoolean(env.ZERO_COST_DISABLE_MCP, true)) {
          logEvent(env, "warn", context, "mcp.blocked.zero_cost");
          response = jsonResponse({ error: "MCP is disabled in zero-cost mode" }, 403);
          return withRequestId(response, context.requestId);
        }

        response = await handleMcpInvoke(request, env, context, url.pathname);
        return withRequestId(response, context.requestId);
      }

      logEvent(env, "warn", context, "route.not_found");
      response = jsonResponse({ error: "Not found" }, 404);
      return withRequestId(response, context.requestId);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unhandled gateway error";
      logEvent(env, "error", context, "request.unhandled_error", { message });

      response = jsonResponse(
        { error: `internal gateway error; reference = ${context.requestId}` },
        500
      );
      return withRequestId(response, context.requestId);
    } finally {
      const durationMs = Date.now() - context.startMs;
      logEvent(env, "info", context, "request.completed", { duration_ms: durationMs });
    }
  }
};

// Handles OpenAI /v1/chat/completions payloads.
// Steps:
// 1) Validate payload basics
// 2) Resolve model alias
// 3) Enforce zero-cost request guardrails
// 4) Route to chosen provider
async function handleChatCompletions(request: Request, env: Env, context: RequestContext): Promise<Response> {
  let body: OpenAIChatRequest;

  try {
    body = (await request.json()) as OpenAIChatRequest;
  } catch {
    logEvent(env, "warn", context, "chat.invalid_json");
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  if (!body.model || !Array.isArray(body.messages) || body.messages.length === 0) {
    logEvent(env, "warn", context, "chat.invalid_request_shape", {
      has_model: Boolean(body.model),
      message_count: Array.isArray(body.messages) ? body.messages.length : 0
    });
    return jsonResponse({ error: "model and messages are required" }, 400);
  }

  const registry = resolveModelRegistry(env);
  const modelConfig = registry[body.model];

  if (!modelConfig) {
    logEvent(env, "warn", context, "chat.unknown_model", { model_alias: body.model });
    return jsonResponse({ error: `Unknown model '${body.model}'` }, 404);
  }

  // In zero-cost mode we restrict provider choice and request size.
  const maxOutputTokens = isZeroCostMode(env) ? readInt(env.ZERO_COST_MAX_OUTPUT_TOKENS, 512) : undefined;
  const zeroCostViolation = validateZeroCostChatGuardrails(body, modelConfig, env, maxOutputTokens);

  if (zeroCostViolation) {
    logEvent(env, "warn", context, "chat.zero_cost_block", {
      model_alias: body.model,
      provider: modelConfig.provider,
      message_count: body.messages.length,
      max_tokens: typeof body.max_tokens === "number" ? body.max_tokens : null,
      reason: zeroCostViolation
    });
    return jsonResponse({ error: zeroCostViolation }, 400);
  }
  const streamRequested = body.stream === true;
  const defaultMaxTokens = body.max_tokens === undefined && body.max_completion_tokens === undefined
    ? maxOutputTokens
    : undefined;

  logEvent(env, "info", context, "chat.route.selected", {
    model_alias: body.model,
    provider: modelConfig.provider,
    provider_model: modelConfig.providerModel,
    message_count: body.messages.length,
    max_tokens: typeof body.max_tokens === "number" ? body.max_tokens : null,
    stream: streamRequested
  });

  // Provider path A: Workers AI binding
  if (modelConfig.provider === "workers-ai") {
    if (!env.AI || typeof env.AI.run !== "function") {
      logEvent(env, "error", context, "chat.workers_ai_missing_binding");
      return jsonResponse({ error: "Workers AI binding 'AI' is not configured" }, 500);
    }

    const aiInput = {
      messages: body.messages,
      temperature: body.temperature,
      max_tokens: body.max_tokens ?? body.max_completion_tokens ?? defaultMaxTokens,
      stream: streamRequested
    };

    const providerStart = Date.now();

    try {
      const result = await env.AI.run(modelConfig.providerModel, aiInput);
      const durationMs = Date.now() - providerStart;

      if (streamRequested) {
        if (!(result instanceof ReadableStream)) {
          logEvent(env, "error", context, "chat.workers_ai_stream_missing", {
            provider_model: modelConfig.providerModel,
            provider_duration_ms: durationMs
          });
          return jsonResponse({ error: `Workers AI streaming response was not available; reference = ${context.requestId}` }, 502);
        }

        logEvent(env, "info", context, "chat.workers_ai_stream_start", {
          provider_model: modelConfig.providerModel,
          provider_duration_ms: durationMs
        });

        return streamResponse(result);
      }

      const content = extractWorkersAiText(result);

      logEvent(env, "info", context, "chat.workers_ai_success", {
        provider_model: modelConfig.providerModel,
        provider_duration_ms: durationMs
      });

      return jsonResponse(buildOpenAIResponse(body.model, content), 200);
    } catch (error) {
      const durationMs = Date.now() - providerStart;
      const message = error instanceof Error ? error.message : "Workers AI request failed";

      logEvent(env, "error", context, "chat.workers_ai_error", {
        provider_model: modelConfig.providerModel,
        provider_duration_ms: durationMs,
        message
      });

      return jsonResponse({ error: `Workers AI request failed; reference = ${context.requestId}` }, 502);
    }
  }

  // Provider path B: OpenAI-compatible upstream (vLLM/TGI/Ollama gateway/etc.)
  // Upstream can come from model-level baseUrl or default base URL.
  const upstreamBase = modelConfig.baseUrl || env.DEFAULT_OPENAI_UPSTREAM || "";

  if (!upstreamBase) {
    logEvent(env, "error", context, "chat.upstream_missing", {
      model_alias: body.model,
      provider_model: modelConfig.providerModel
    });
    return jsonResponse({ error: "No openai-compatible upstream configured" }, 500);
  }

  const upstreamUrl = `${upstreamBase.replace(/\/$/, "")}/chat/completions`;
  const upstreamApiKey = modelConfig.apiKey || env.OPENAI_COMPAT_API_KEY || "";

  if (modelConfig.requiredApiKeyEnv && !upstreamApiKey) {
    logEvent(env, "warn", context, "chat.upstream_key_missing", {
      model_alias: body.model,
      provider: modelConfig.provider,
      required_secret: modelConfig.requiredApiKeyEnv
    });
    return jsonResponse(
      {
        error: `Model '${body.model}' is configured but not enabled yet. Add the '${modelConfig.requiredApiKeyEnv}' secret to enable this provider.`
      },
      503
    );
  }

  // Convert public alias -> provider model id before forwarding.
  const forwardedBody = {
    ...body,
    ...(defaultMaxTokens === undefined ? {} : { max_tokens: defaultMaxTokens }),
    model: modelConfig.providerModel
  };

  const providerStart = Date.now();

  try {
    const upstreamRes = await fetch(upstreamUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(upstreamApiKey ? { Authorization: `Bearer ${upstreamApiKey}` } : {})
      },
      body: JSON.stringify(forwardedBody)
    });

    const durationMs = Date.now() - providerStart;

    logEvent(env, upstreamRes.ok ? "info" : "error", context, "chat.upstream_response", {
      upstream_url: sanitizeUrlForLogs(upstreamUrl),
      upstream_status: upstreamRes.status,
      upstream_ok: upstreamRes.ok,
      upstream_content_type: upstreamRes.headers.get("content-type") || "",
      provider_duration_ms: durationMs,
      provider_model: modelConfig.providerModel
    });

    if (streamRequested) {
      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        headers: {
          ...corsHeaders,
          "Content-Type": upstreamRes.headers.get("content-type") || "text/event-stream",
          "Cache-Control": upstreamRes.headers.get("cache-control") || "no-cache"
        }
      });
    }

    const text = await upstreamRes.text();

    // Return upstream body/status mostly unchanged for compatibility.
    return new Response(text, {
      status: upstreamRes.status,
      headers: {
        ...corsHeaders,
        "Content-Type": upstreamRes.headers.get("content-type") || "application/json"
      }
    });
  } catch (error) {
    const durationMs = Date.now() - providerStart;
    const message = error instanceof Error ? error.message : "Upstream request failed";

    logEvent(env, "error", context, "chat.upstream_network_error", {
      upstream_url: sanitizeUrlForLogs(upstreamUrl),
      provider_duration_ms: durationMs,
      message
    });

    return jsonResponse({ error: `Upstream request failed; reference = ${context.requestId}` }, 502);
  }
}

// Proxies JSON-RPC payloads to configured MCP HTTP endpoints.
// Route key is the {server} path segment in /mcp/{server}/invoke
async function handleMcpInvoke(request: Request, env: Env, context: RequestContext, pathname: string): Promise<Response> {
  const serverName = pathname.replace(/^\/mcp\//, "").replace(/\/invoke$/, "").trim();

  if (!serverName) {
    logEvent(env, "warn", context, "mcp.invalid_route");
    return jsonResponse({ error: "MCP server name is required in path /mcp/{server}/invoke" }, 400);
  }

  const routeTable = resolveMcpRouteTable(env);
  const target = routeTable[serverName];

  if (!target?.url) {
    logEvent(env, "warn", context, "mcp.server_not_configured", { server_name: serverName });
    return jsonResponse({ error: `MCP server '${serverName}' is not configured` }, 404);
  }

  let payload: unknown;

  try {
    payload = await request.json();
  } catch {
    logEvent(env, "warn", context, "mcp.invalid_json", { server_name: serverName });
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const providerStart = Date.now();

  try {
    const upstreamRes = await fetch(target.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(target.authToken ? { Authorization: `Bearer ${target.authToken}` } : {})
      },
      body: JSON.stringify(payload)
    });

    const text = await upstreamRes.text();
    const durationMs = Date.now() - providerStart;

    logEvent(env, upstreamRes.ok ? "info" : "error", context, "mcp.proxy_response", {
      server_name: serverName,
      target_url: sanitizeUrlForLogs(target.url),
      upstream_status: upstreamRes.status,
      upstream_ok: upstreamRes.ok,
      provider_duration_ms: durationMs
    });

    return new Response(text, {
      status: upstreamRes.status,
      headers: {
        ...corsHeaders,
        "Content-Type": upstreamRes.headers.get("content-type") || "application/json"
      }
    });
  } catch (error) {
    const durationMs = Date.now() - providerStart;
    const message = error instanceof Error ? error.message : "MCP proxy request failed";

    logEvent(env, "error", context, "mcp.proxy_network_error", {
      server_name: serverName,
      target_url: sanitizeUrlForLogs(target.url),
      provider_duration_ms: durationMs,
      message
    });

    return jsonResponse({ error: `MCP proxy request failed; reference = ${context.requestId}` }, 502);
  }
}

// Resolves model alias mapping.
// MODEL_REGISTRY_JSON (secret) is merged on top of built-in defaults.
function resolveModelRegistry(env: Env): Record<string, ModelConfig> {
  const parsed = parseJson<Record<string, ModelConfig>>(env.MODEL_REGISTRY_JSON);

  if (!parsed) {
    return DEFAULT_MODELS;
  }

  const merged: Record<string, ModelConfig> = { ...DEFAULT_MODELS };

  for (const [name, config] of Object.entries(parsed)) {
    if (!config.provider || !config.providerModel) {
      continue;
    }

    merged[name] = config;
  }

  return merged;
}

// Filters model aliases based on zero-cost allowed provider list.
function filterRegistryForMode(registry: Record<string, ModelConfig>, env: Env): Record<string, ModelConfig> {
  if (!isZeroCostMode(env)) {
    return registry;
  }

  const allowedProviders = parseCsv(env.ZERO_COST_ALLOWED_PROVIDERS, ["openai-compatible"]);
  const filtered: Record<string, ModelConfig> = {};

  for (const [name, config] of Object.entries(registry)) {
    if (allowedProviders.includes(config.provider)) {
      filtered[name] = config;
    }
  }

  return filtered;
}

// Converts internal registry into OpenAI model list response shape.
function toModelList(registry: Record<string, ModelConfig>): Array<Record<string, string>> {
  return Object.keys(registry).map((name) => ({
    id: name,
    object: "model",
    owned_by: "edge-ai-agent-lab"
  }));
}

// Bearer token auth check.
// Production should prefer API_KEYS_SECRET.
// API_KEYS remains as a local/demo fallback.
function isAuthorized(request: Request, env: Env): boolean {
  const configuredKeys = env.API_KEYS_SECRET || env.API_KEYS || "";

  const keys = configuredKeys
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  if (keys.length === 0) {
    return false;
  }

  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";

  return keys.includes(token);
}

// Builds a small OpenAI-compatible response object for Workers AI text results.
function buildOpenAIResponse(requestModel: string, text: string): Record<string, unknown> {
  return {
    id: `chatcmpl_${crypto.randomUUID()}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: requestModel,
    choices: [
      {
        index: 0,
        finish_reason: "stop",
        message: {
          role: "assistant",
          content: text
        }
      }
    ]
  };
}

// Workers AI returns different result shapes by task/model.
// This helper tries common fields and falls back to JSON string.
function extractWorkersAiText(result: unknown): string {
  if (typeof result === "string") {
    return result;
  }

  if (result && typeof result === "object") {
    const record = result as Record<string, unknown>;

    if (typeof record.response === "string") {
      return record.response;
    }

    if (Array.isArray(record.result) && record.result.length > 0) {
      const first = record.result[0] as Record<string, unknown>;
      const text = first?.response;
      if (typeof text === "string") {
        return text;
      }
    }
  }

  return JSON.stringify(result);
}

// JSON response helper that always includes CORS headers.
function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json"
    }
  });
}

// Simple HTML response helper for the public root page.
function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "text/html; charset=utf-8"
    }
  });
}

function streamResponse(body: ReadableStream, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache"
    }
  });
}

// Small public landing page for browser users.
function buildHomePage(zeroCostMode: boolean, versionInfo: VersionInfo): string {
  const versionId = versionInfo.id || "local-dev";
  const versionTimestamp = versionInfo.timestamp || "not available";
  const versionTag = versionInfo.tag || "";
  const versionLine = versionTag
    ? `<strong>Version:</strong> ${escapeHtml(versionId)} <span style="color: var(--muted);">(${escapeHtml(versionTag)})</span><br><strong>Deployed:</strong> ${escapeHtml(versionTimestamp)}`
    : `<strong>Version:</strong> ${escapeHtml(versionId)}<br><strong>Deployed:</strong> ${escapeHtml(versionTimestamp)}`;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Edge AI Agent Lab</title>
    <style>
      :root {
        color-scheme: light;
        --bg: #f3f6fb;
        --panel: #ffffff;
        --ink: #142033;
        --muted: #5f6c80;
        --line: #d7dfeb;
        --accent: #0b6bcb;
        --accent-soft: #e9f3ff;
        --accent-strong: #07529a;
        --success-soft: #ecfdf3;
        --success-ink: #166534;
        --shadow: 0 18px 60px rgba(20, 33, 61, 0.08);
        --radius-xl: 22px;
        --radius-lg: 16px;
        --radius-md: 12px;
        --space-1: 8px;
        --space-2: 12px;
        --space-3: 16px;
        --space-4: 20px;
        --space-5: 28px;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        font-family: "Segoe UI", "Helvetica Neue", ui-sans-serif, sans-serif;
        background:
          radial-gradient(circle at top left, #eef5ff 0, transparent 30%),
          linear-gradient(180deg, #f8fbff 0%, var(--bg) 100%);
        color: var(--ink);
      }
      main {
        max-width: 980px;
        margin: 0 auto;
        padding: 48px 20px 72px;
      }
      .panel {
        background: var(--panel);
        border: 1px solid var(--line);
        border-radius: var(--radius-xl);
        padding: var(--space-5);
        box-shadow: var(--shadow);
      }
      .heroHeader {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: var(--space-4);
        flex-wrap: wrap;
      }
      .eyebrow,
      .pill {
        display: inline-block;
        margin-bottom: 12px;
        padding: 6px 10px;
        border-radius: 999px;
        background: var(--accent-soft);
        color: var(--accent);
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 0.04em;
        text-transform: uppercase;
      }
      .pill {
        margin-bottom: 0;
      }
      h1 {
        margin: 0 0 12px;
        font-size: clamp(32px, 6vw, 52px);
        line-height: 1;
      }
      p {
        margin: 0 0 16px;
        color: var(--muted);
        line-height: 1.6;
      }
      .grid {
        display: grid;
        gap: 16px;
        margin-top: 24px;
      }
      @media (min-width: 760px) {
        .grid { grid-template-columns: 1fr 1fr; }
      }
      .card {
        border: 1px solid var(--line);
        border-radius: var(--radius-lg);
        padding: 18px;
        background: #fcfdff;
      }
      .card h2 {
        margin: 0 0 10px;
        font-size: 18px;
      }
      .metaRow {
        display: grid;
        gap: var(--space-3);
        margin-top: 24px;
      }
      @media (min-width: 760px) {
        .metaRow {
          grid-template-columns: 1fr 1fr;
        }
      }
      code {
        font-family: Consolas, "Courier New", monospace;
        font-size: 0.95em;
      }
      ul {
        margin: 0;
        padding-left: 18px;
        color: var(--muted);
      }
      li { margin-bottom: 8px; }
      .status {
        margin-top: 24px;
        padding: 14px 16px;
        border-radius: var(--radius-lg);
        background: #f8fafc;
        border: 1px solid var(--line);
        color: var(--ink);
      }
      .status strong {
        display: inline-block;
        margin-right: 6px;
      }
      .statusSuccess {
        background: var(--success-soft);
        color: var(--success-ink);
        border-color: #ccefd8;
      }
      .tester {
        margin-top: 24px;
        border: 1px solid var(--line);
        border-radius: var(--radius-lg);
        padding: 18px;
        background: #fcfdff;
      }
      .tester h2 {
        margin: 0 0 12px;
        font-size: 18px;
      }
      .testerGrid {
        display: grid;
        gap: 16px;
        margin-top: 16px;
      }
      @media (min-width: 760px) {
        .testerGrid {
          grid-template-columns: 1fr 1fr;
        }
      }
      .testerPanel {
        border: 1px solid var(--line);
        border-radius: var(--radius-lg);
        padding: 16px;
        background: #ffffff;
      }
      .testerPanel h3 {
        margin: 0 0 10px;
        font-size: 16px;
      }
      .field {
        margin-bottom: 12px;
      }
      label {
        display: block;
        margin-bottom: 6px;
        font-size: 14px;
        color: var(--ink);
        font-weight: 600;
      }
      input, textarea, select {
        width: 100%;
        border: 1px solid var(--line);
        border-radius: var(--radius-md);
        padding: 12px;
        font: inherit;
        color: var(--ink);
        background: #fff;
      }
      input:focus, textarea:focus, select:focus {
        outline: none;
        border-color: var(--accent);
        box-shadow: 0 0 0 3px rgba(11, 107, 203, 0.12);
      }
      textarea {
        min-height: 120px;
        resize: vertical;
      }
      .actions {
        display: flex;
        gap: 12px;
        flex-wrap: wrap;
        margin-top: 12px;
      }
      button {
        border: 0;
        border-radius: 999px;
        padding: 11px 16px;
        background: var(--accent);
        color: white;
        font: inherit;
        font-weight: 600;
        cursor: pointer;
        transition: background 120ms ease, transform 120ms ease;
      }
      button:hover {
        background: var(--accent-strong);
      }
      button:active {
        transform: translateY(1px);
      }
      button.secondary {
        background: #e8eef8;
        color: #16324f;
      }
      pre {
        margin: 16px 0 0;
        padding: 14px;
        border-radius: var(--radius-md);
        background: #0f172a;
        color: #e2e8f0;
        overflow: auto;
        white-space: pre-wrap;
        word-break: break-word;
      }
      a { color: var(--accent); text-decoration: none; }
      a:hover { text-decoration: underline; }
    </style>
  </head>
  <body>
    <main>
      <section class="panel">
        <div class="heroHeader">
          <div>
            <div class="eyebrow">Cloudflare Worker Gateway</div>
            <h1>Edge AI Agent Lab</h1>
            <p>
              This service exposes an OpenAI-compatible API on Cloudflare Workers and routes
              requests to configured model providers such as Workers AI or OpenAI-compatible backends.
            </p>
            <p>
              This root page is public for orientation. Protected API routes require a Bearer token.
            </p>
          </div>
          <div class="pill">OpenAI-Compatible</div>
        </div>

        <div class="grid">
          <article class="card">
            <h2>Public Route</h2>
            <ul>
              <li><code>GET /health</code> returns service status and zero-cost mode</li>
            </ul>
          </article>

          <article class="card">
            <h2>Protected Routes</h2>
            <ul>
              <li><code>GET /v1/models</code></li>
              <li><code>POST /v1/chat/completions</code></li>
              <li><code>GET /mcp/servers</code></li>
              <li><code>POST /mcp/{server}/invoke</code></li>
            </ul>
          </article>
        </div>

        <div class="metaRow">
        <div class="status statusSuccess">
          <strong>Status:</strong> Service is online. Zero-cost mode is currently <strong>${zeroCostMode ? "enabled" : "disabled"}</strong>.
        </div>

        <div class="status">
          ${versionLine}
        </div>
        </div>

        <section class="tester">
          <h2>Browser Test Console</h2>
          <p>
            Enter a Bearer token to test protected routes from the browser. The key stays in the current page session only.
          </p>

          <div class="field">
            <label for="apiKey">Bearer token</label>
            <input id="apiKey" type="password" placeholder="Paste your API key">
          </div>

          <div class="testerGrid">
            <div class="testerPanel">
              <h3>Model List Test</h3>
              <div class="actions">
                <button id="modelsButton" type="button">Test /v1/models</button>
                <button id="clearButton" class="secondary" type="button">Clear output</button>
              </div>
            </div>

            <div class="testerPanel">
              <h3>Chat Completion Test</h3>
              <div class="field">
                <label for="modelSelect">Model alias for chat test</label>
                <select id="modelSelect">
                  <option value="llama3.1-8b">llama3.1-8b</option>
                </select>
              </div>

              <div class="field">
                <label for="chatPrompt">Chat prompt</label>
                <textarea id="chatPrompt">Say hello in one sentence.</textarea>
              </div>

              <div class="actions">
                <button id="chatButton" type="button">Test /v1/chat/completions</button>
              </div>
            </div>

            <div class="testerPanel">
              <h3>MCP Test</h3>
              <p style="margin: 0 0 12px; color: var(--muted);">
                Discover configured MCP servers, inspect available tools, and run a basic <code>tools/call</code> request.
              </p>
              <div class="field">
                <label for="mcpServerSelect">MCP server</label>
                <select id="mcpServerSelect">
                  <option value="">No servers loaded</option>
                </select>
              </div>
              <div class="field">
                <label for="mcpToolSelect">Tool call test</label>
                <select id="mcpToolSelect">
                  <option value="time_now">time_now</option>
                  <option value="worker_info">worker_info</option>
                  <option value="echo">echo</option>
                </select>
              </div>
              <div class="field">
                <label for="mcpEchoInput">Echo text for <code>echo</code></label>
                <input id="mcpEchoInput" type="text" value="hello from the browser MCP test" />
              </div>
              <div class="actions">
                <button id="mcpServersButton" type="button">Test /mcp/servers</button>
                <button id="mcpToolsButton" type="button">Test tools/list</button>
                <button id="mcpCallButton" type="button">Test tools/call</button>
              </div>
            </div>
          </div>

          <pre id="output">No request run yet.</pre>
        </section>
      </section>
    </main>
    <script>
      const apiKeyInput = document.getElementById("apiKey");
      const modelSelect = document.getElementById("modelSelect");
      const mcpServerSelect = document.getElementById("mcpServerSelect");
      const mcpToolSelect = document.getElementById("mcpToolSelect");
      const mcpEchoInput = document.getElementById("mcpEchoInput");
      const chatPromptInput = document.getElementById("chatPrompt");
      const output = document.getElementById("output");
      const modelsButton = document.getElementById("modelsButton");
      const chatButton = document.getElementById("chatButton");
      const mcpServersButton = document.getElementById("mcpServersButton");
      const mcpToolsButton = document.getElementById("mcpToolsButton");
      const mcpCallButton = document.getElementById("mcpCallButton");
      const clearButton = document.getElementById("clearButton");

      function writeOutput(label, value) {
        const formatted = typeof value === "string" ? value : JSON.stringify(value, null, 2);
        output.textContent = label + "\\n\\n" + formatted;
      }

      function buildHeaders() {
        const apiKey = apiKeyInput.value.trim();
        if (!apiKey) {
          throw new Error("Enter a Bearer token first.");
        }
        return {
          "Authorization": "Bearer " + apiKey,
          "Content-Type": "application/json"
        };
      }

      function updateModelOptions(models) {
        const previousValue = modelSelect.value;
        modelSelect.innerHTML = "";

        if (!Array.isArray(models) || models.length === 0) {
          const option = document.createElement("option");
          option.value = "";
          option.textContent = "No models returned";
          modelSelect.appendChild(option);
          return;
        }

        for (const model of models) {
          if (!model || typeof model.id !== "string") {
            continue;
          }

          const option = document.createElement("option");
          option.value = model.id;
          option.textContent = model.id;
          modelSelect.appendChild(option);
        }

        const hasPreviousValue = Array.from(modelSelect.options).some((option) => option.value === previousValue);
        if (hasPreviousValue) {
          modelSelect.value = previousValue;
        }
      }

      function updateMcpServerOptions(servers) {
        const previousValue = mcpServerSelect.value;
        mcpServerSelect.innerHTML = "";

        if (!Array.isArray(servers) || servers.length === 0) {
          const option = document.createElement("option");
          option.value = "";
          option.textContent = "No servers returned";
          mcpServerSelect.appendChild(option);
          return;
        }

        for (const server of servers) {
          if (!server || typeof server.id !== "string") {
            continue;
          }

          const option = document.createElement("option");
          option.value = server.id;
          option.textContent = server.id;
          mcpServerSelect.appendChild(option);
        }

        const hasPreviousValue = Array.from(mcpServerSelect.options).some((option) => option.value === previousValue);
        if (hasPreviousValue) {
          mcpServerSelect.value = previousValue;
        }
      }

      async function runModelsTest() {
        try {
          writeOutput("Request", "Loading /v1/models ...");
          const response = await fetch("/v1/models", {
            method: "GET",
            headers: buildHeaders()
          });
          const text = await response.text();
          let body;
          try {
            body = JSON.parse(text);
          } catch {
            body = text;
          }
          if (response.ok && body && Array.isArray(body.data)) {
            updateModelOptions(body.data);
          }
          writeOutput("Response " + response.status, body);
        } catch (error) {
          writeOutput("Error", error instanceof Error ? error.message : String(error));
        }
      }

      async function runChatTest() {
        try {
          writeOutput("Request", "Loading /v1/chat/completions ...");
          const prompt = chatPromptInput.value.trim() || "Say hello in one sentence.";
          const model = modelSelect.value || "llama3.1-8b";
          const payload = {
            model,
            messages: [
              { role: "user", content: prompt }
            ],
            max_tokens: 64
          };
          const response = await fetch("/v1/chat/completions", {
            method: "POST",
            headers: buildHeaders(),
            body: JSON.stringify(payload)
          });
          const text = await response.text();
          let body;
          try {
            body = JSON.parse(text);
          } catch {
            body = text;
          }
          writeOutput("Response " + response.status, body);
        } catch (error) {
          writeOutput("Error", error instanceof Error ? error.message : String(error));
        }
      }

      async function runMcpServersTest() {
        try {
          writeOutput("Request", "Loading /mcp/servers ...");
          const response = await fetch("/mcp/servers", {
            method: "GET",
            headers: buildHeaders()
          });
          const text = await response.text();
          let body;
          try {
            body = JSON.parse(text);
          } catch {
            body = text;
          }
          if (response.ok && body && Array.isArray(body.data)) {
            updateMcpServerOptions(body.data);
          }
          writeOutput("Response " + response.status, body);
        } catch (error) {
          writeOutput("Error", error instanceof Error ? error.message : String(error));
        }
      }

      async function runMcpToolsListTest() {
        try {
          const server = mcpServerSelect.value.trim();
          if (!server) {
            throw new Error("Load MCP servers first, then select a server.");
          }

          writeOutput("Request", "Loading /mcp/" + server + "/invoke ...");
          const response = await fetch("/mcp/" + encodeURIComponent(server) + "/invoke", {
            method: "POST",
            headers: buildHeaders(),
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: "browser-tools-list",
              method: "tools/list",
              params: {}
            })
          });
          const text = await response.text();
          let body;
          try {
            body = JSON.parse(text);
          } catch {
            body = text;
          }
          writeOutput("Response " + response.status, body);
        } catch (error) {
          writeOutput("Error", error instanceof Error ? error.message : String(error));
        }
      }

      async function runMcpToolCallTest() {
        try {
          const server = mcpServerSelect.value.trim();
          if (!server) {
            throw new Error("Load MCP servers first, then select a server.");
          }

          const toolName = mcpToolSelect.value.trim() || "time_now";
          const argumentsPayload = toolName === "echo"
            ? { text: (mcpEchoInput.value || "").trim() || "hello from the browser MCP test" }
            : {};

          writeOutput("Request", "Calling " + toolName + " via /mcp/" + server + "/invoke ...");
          const response = await fetch("/mcp/" + encodeURIComponent(server) + "/invoke", {
            method: "POST",
            headers: buildHeaders(),
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: "browser-tools-call",
              method: "tools/call",
              params: {
                name: toolName,
                arguments: argumentsPayload
              }
            })
          });
          const text = await response.text();
          let body;
          try {
            body = JSON.parse(text);
          } catch {
            body = text;
          }
          writeOutput("Response " + response.status, body);
        } catch (error) {
          writeOutput("Error", error instanceof Error ? error.message : String(error));
        }
      }

      modelsButton.addEventListener("click", runModelsTest);
      chatButton.addEventListener("click", runChatTest);
      mcpServersButton.addEventListener("click", runMcpServersTest);
      mcpToolsButton.addEventListener("click", runMcpToolsListTest);
      mcpCallButton.addEventListener("click", runMcpToolCallTest);
      clearButton.addEventListener("click", () => {
        output.textContent = "No request run yet.";
      });
    </script>
  </body>
</html>`;
}

// Adds a request id header for easier troubleshooting.
function withRequestId(response: Response, requestId: string): Response {
  const headers = new Headers(response.headers);
  headers.set("x-request-id", requestId);

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

// Safe parse helper for optional JSON env vars.
function parseJson<T>(value: string | undefined): T | null {
  if (!value || !value.trim()) {
    return null;
  }

  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

// Zero-cost mode is ON by default unless explicitly disabled.
function isZeroCostMode(env: Env): boolean {
  return readBoolean(env.ZERO_COST_MODE, true);
}

// Enforces zero-cost constraints for chat requests.
// Returns null if request is allowed, or an error message if blocked.
function validateZeroCostChatGuardrails(
  body: OpenAIChatRequest, modelConfig: ModelConfig, env: Env, maxOutputTokens: number | undefined
): string | null {
  if (maxOutputTokens === undefined) {
    return null;
  }

  const allowedProviders = parseCsv(env.ZERO_COST_ALLOWED_PROVIDERS, ["openai-compatible"]);
  if (!allowedProviders.includes(modelConfig.provider)) {
    return `Provider '${modelConfig.provider}' is not allowed in zero-cost mode`;
  }

  const maxMessages = readInt(env.ZERO_COST_MAX_MESSAGES, 20);
  if (body.messages.length > maxMessages) {
    return `Too many messages. zero-cost mode limit is ${maxMessages}`;
  }

  // Approximate prompt size as total message character count.
  let promptChars = 0;
  for (const message of body.messages) {
    const contentLength = message.content ? message.content.length : 0;
    promptChars += contentLength;
  }

  const maxPromptChars = readInt(env.ZERO_COST_MAX_PROMPT_CHARS, 12000);
  if (promptChars > maxPromptChars) {
    return `Prompt is too large. zero-cost mode limit is ${maxPromptChars} characters`;
  }

  for (const field of ["max_tokens", "max_completion_tokens"] as const) {
    const value = body[field];
    if (value === undefined) {
      continue;
    }
    if (!Number.isInteger(value) || value < 1) {
      return `${field} must be a positive integer in zero-cost mode`;
    }
    if (value > maxOutputTokens) {
      return `${field} exceeds zero-cost mode limit (${maxOutputTokens})`;
    }
  }

  return null;
}

// Parses common true/false strings from env vars.
function readBoolean(value: string | undefined, fallback: boolean): boolean {
  if (!value) {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();

  if (normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on") {
    return true;
  }

  if (normalized === "0" || normalized === "false" || normalized === "no" || normalized === "off") {
    return false;
  }

  return fallback;
}

// Parses positive integer env vars with fallback.
function readInt(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return parsed;
}

// Parses comma-separated env var values.
function parseCsv(value: string | undefined, fallback: string[]): string[] {
  if (!value || !value.trim()) {
    return fallback;
  }

  const items = value.split(",");
  const parsed: string[] = [];

  for (const item of items) {
    const trimmed = item.trim();
    if (trimmed.length > 0) {
      parsed.push(trimmed);
    }
  }

  if (parsed.length === 0) {
    return fallback;
  }

  return parsed;
}

function resolveMcpRouteTable(env: Env): Record<string, { url: string; authToken?: string }> {
  return parseJson<Record<string, { url: string; authToken?: string }>>(env.MCP_SERVERS_JSON) || {};
}

function readVersionInfo(env: Env): VersionInfo {
  const metadata = env.CF_VERSION_METADATA;

  return {
    id: metadata?.id || null,
    tag: metadata?.tag || null,
    timestamp: metadata?.timestamp || null
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Returns a safe URL string for logs (no query string, no user/pass).
function sanitizeUrlForLogs(urlValue: string): string {
  try {
    const url = new URL(urlValue);
    const portPart = url.port ? `:${url.port}` : "";
    return `${url.protocol}//${url.hostname}${portPart}${url.pathname}`;
  } catch {
    return "invalid-url";
  }
}

// Best-effort request id:
// - Cloudflare request id when available
// - random UUID fallback for local/dev
function getRequestId(request: Request): string {
  const cloudflareRay = request.headers.get("cf-ray");

  if (cloudflareRay && cloudflareRay.trim().length > 0) {
    return cloudflareRay.trim();
  }

  return crypto.randomUUID();
}

// Centralized structured logging.
// - error and warn logs are always emitted
// - info and debug logs are emitted only when DEBUG_LOGS=true
function logEvent(
  env: Env,
  level: LogLevel,
  context: RequestContext,
  event: string,
  details: Record<string, unknown> = {}
): void {
  const debugLogsEnabled = readBoolean(env.DEBUG_LOGS, false);

  if ((level === "debug" || level === "info") && !debugLogsEnabled) {
    return;
  }

  const entry: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
    level,
    event,
    request_id: context.requestId,
    method: context.method,
    path: context.path,
    ...details
  };

  const line = JSON.stringify(entry);

  if (level === "error") {
    console.error(line);
    return;
  }

  if (level === "warn") {
    console.warn(line);
    return;
  }

  console.log(line);
}
