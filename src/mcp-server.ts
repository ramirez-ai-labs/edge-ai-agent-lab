export interface Env {
  CF_VERSION_METADATA?: {
    id?: string;
    tag?: string;
    timestamp?: string;
  };

  MCP_SHARED_TOKEN?: string;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: unknown;
}

interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Authorization,Content-Type"
};

const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "time_now",
    description: "Return the current UTC timestamp from the MCP server.",
    inputSchema: {
      type: "object",
      properties: {}
    }
  },
  {
    name: "echo",
    description: "Echo back a short string for connectivity and tool-call testing.",
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "Short text to echo back."
        }
      },
      required: ["text"]
    }
  },
  {
    name: "worker_info",
    description: "Return MCP worker version metadata and basic service information.",
    inputSchema: {
      type: "object",
      properties: {}
    }
  }
];

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      return jsonResponse({
        ok: true,
        service: "edge-ai-agent-lab-mcp",
        version: readVersionInfo(env),
        tools: TOOL_DEFINITIONS.map((tool) => tool.name)
      });
    }

    if (request.method === "GET" && url.pathname === "/mcp") {
      return jsonResponse({
        name: "edge-ai-agent-lab-mcp",
        transport: "streamable-http",
        tools: TOOL_DEFINITIONS.map((tool) => ({
          name: tool.name,
          description: tool.description
        }))
      });
    }

    if (request.method !== "POST" || url.pathname !== "/mcp") {
      return jsonResponse({ error: "Not found" }, 404);
    }

    if (!isAuthorized(request, env)) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    let body: JsonRpcRequest;

    try {
      body = (await request.json()) as JsonRpcRequest;
    } catch {
      return jsonResponse({
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32700,
          message: "Parse error"
        }
      }, 400);
    }

    const method = body.method || "";

    if (body.jsonrpc !== "2.0" || !method) {
      return jsonRpcError(body.id ?? null, -32600, "Invalid Request", 400);
    }

    if (method === "initialize") {
      return jsonRpcResult(body.id ?? null, {
        protocolVersion: "2025-03-26",
        serverInfo: {
          name: "edge-ai-agent-lab-mcp",
          version: readVersionInfo(env).id || "local-dev"
        },
        capabilities: {
          tools: {}
        }
      });
    }

    if (method === "ping") {
      return jsonRpcResult(body.id ?? null, {});
    }

    if (method === "tools/list") {
      return jsonRpcResult(body.id ?? null, {
        tools: TOOL_DEFINITIONS
      });
    }

    if (method === "tools/call") {
      return handleToolCall(body.id ?? null, body.params, env);
    }

    if (method === "resources/list") {
      return jsonRpcResult(body.id ?? null, {
        resources: []
      });
    }

    if (method === "prompts/list") {
      return jsonRpcResult(body.id ?? null, {
        prompts: []
      });
    }

    return jsonRpcError(body.id ?? null, -32601, `Method '${method}' not found`, 404);
  }
};

function handleToolCall(id: string | number | null, params: unknown, env: Env): Response {
  if (!params || typeof params !== "object") {
    return jsonRpcError(id, -32602, "Invalid params", 400);
  }

  const record = params as Record<string, unknown>;
  const toolName = typeof record.name === "string" ? record.name : "";
  const argumentsObject = record.arguments && typeof record.arguments === "object"
    ? (record.arguments as Record<string, unknown>)
    : {};

  if (toolName === "time_now") {
    return jsonRpcResult(id, {
      content: [
        {
          type: "text",
          text: new Date().toISOString()
        }
      ]
    });
  }

  if (toolName === "echo") {
    const text = typeof argumentsObject.text === "string" ? argumentsObject.text.trim() : "";

    if (!text) {
      return jsonRpcError(id, -32602, "Tool 'echo' requires a non-empty 'text' argument", 400);
    }

    return jsonRpcResult(id, {
      content: [
        {
          type: "text",
          text
        }
      ]
    });
  }

  if (toolName === "worker_info") {
    return jsonRpcResult(id, {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            service: "edge-ai-agent-lab-mcp",
            version: readVersionInfo(env)
          }, null, 2)
        }
      ]
    });
  }

  return jsonRpcError(id, -32601, `Tool '${toolName}' not found`, 404);
}

function isAuthorized(request: Request, env: Env): boolean {
  const expectedToken = env.MCP_SHARED_TOKEN?.trim() || "";

  if (!expectedToken) {
    return true;
  }

  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  return token === expectedToken;
}

function readVersionInfo(env: Env): { id: string | null; tag: string | null; timestamp: string | null } {
  const metadata = env.CF_VERSION_METADATA;

  return {
    id: metadata?.id || null,
    tag: metadata?.tag || null,
    timestamp: metadata?.timestamp || null
  };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json"
    }
  });
}

function jsonRpcResult(id: string | number | null, result: unknown): Response {
  return jsonResponse({
    jsonrpc: "2.0",
    id,
    result
  });
}

function jsonRpcError(id: string | number | null, code: number, message: string, status = 400): Response {
  return jsonResponse({
    jsonrpc: "2.0",
    id,
    error: {
      code,
      message
    }
  }, status);
}
