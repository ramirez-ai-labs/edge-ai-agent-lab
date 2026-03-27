export interface Env {
  AI?: {
    run: (model: string, input: unknown) => Promise<unknown>;
  };

  // Public/non-secret vars from wrangler.toml
  API_KEYS?: string;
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

interface ModelConfig {
  // Which backend family to use
  provider: ProviderType;

  // Actual provider model id (can differ from public alias)
  providerModel: string;

  // Optional per-model upstream override
  baseUrl?: string;

  // Optional per-model API key override
  apiKey?: string;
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
  "qwen2.5-coder-7b": {
    provider: "workers-ai",
    providerModel: "@cf/qwen/qwen2.5-coder-7b-instruct"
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

      // Health is intentionally public so operators can verify liveness quickly.
      if (request.method === "GET" && url.pathname === "/health") {
        response = jsonResponse({ ok: true, service: "edge-ai-agent-lab", zero_cost_mode: zeroCostMode }, 200);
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
  const zeroCostViolation = validateZeroCostChatGuardrails(body, modelConfig, env);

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

  if (body.stream === true) {
    logEvent(env, "warn", context, "chat.streaming_not_supported");
    return jsonResponse({ error: "Streaming is not enabled in this starter" }, 400);
  }

  logEvent(env, "info", context, "chat.route.selected", {
    model_alias: body.model,
    provider: modelConfig.provider,
    provider_model: modelConfig.providerModel,
    message_count: body.messages.length,
    max_tokens: typeof body.max_tokens === "number" ? body.max_tokens : null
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
      max_tokens: body.max_tokens
    };

    const providerStart = Date.now();

    try {
      const result = await env.AI.run(modelConfig.providerModel, aiInput);
      const content = extractWorkersAiText(result);
      const durationMs = Date.now() - providerStart;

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

  // Convert public alias -> provider model id before forwarding.
  const forwardedBody = {
    ...body,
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

    const text = await upstreamRes.text();
    const durationMs = Date.now() - providerStart;

    logEvent(env, upstreamRes.ok ? "info" : "error", context, "chat.upstream_response", {
      upstream_url: sanitizeUrlForLogs(upstreamUrl),
      upstream_status: upstreamRes.status,
      upstream_ok: upstreamRes.ok,
      upstream_content_type: upstreamRes.headers.get("content-type") || "",
      provider_duration_ms: durationMs,
      provider_model: modelConfig.providerModel
    });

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

  const routeTable = parseJson<Record<string, { url: string; authToken?: string }>>(env.MCP_SERVERS_JSON) || {};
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
// API_KEYS is a comma-separated list: "key1,key2,key3"
function isAuthorized(request: Request, env: Env): boolean {
  const keys = (env.API_KEYS || "")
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
function validateZeroCostChatGuardrails(body: OpenAIChatRequest, modelConfig: ModelConfig, env: Env): string | null {
  if (!isZeroCostMode(env)) {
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

  const maxOutputTokens = readInt(env.ZERO_COST_MAX_OUTPUT_TOKENS, 512);
  if (typeof body.max_tokens === "number" && body.max_tokens > maxOutputTokens) {
    return `max_tokens exceeds zero-cost mode limit (${maxOutputTokens})`;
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
