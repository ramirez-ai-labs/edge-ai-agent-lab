# Local Test Plan

This guide verifies the Worker locally before any Cloudflare deployment.

## Prerequisites

- local upstream is running if you want chat completions to succeed
- `.dev.vars` exists if you need local secrets such as `MODEL_REGISTRY_JSON`
- `npm install` has been run

## Start the Worker

```powershell
npm run dev
```

Expected:
- local server starts on `http://127.0.0.1:8787`

## Test 1: Health

```powershell
curl http://127.0.0.1:8787/health
```

Expected:
- `200 OK`
- response includes `ok: true`
- response includes `zero_cost_mode`

## Test 2: Unauthorized Models Request

```powershell
curl http://127.0.0.1:8787/v1/models
```

Expected:
- `401 Unauthorized`

## Test 3: Authorized Models Request

```powershell
curl -H "Authorization: Bearer dev-local-key" http://127.0.0.1:8787/v1/models
```

Expected:
- `200 OK`
- response contains model aliases from the active registry

## Test 4: Successful Chat Request

```powershell
$body = @{
  model = "qwen2.5-7b"
  messages = @(@{ role = "user"; content = "Say hello in one sentence." })
  max_tokens = 64
} | ConvertTo-Json -Depth 5

Invoke-RestMethod -Method POST -Uri "http://127.0.0.1:8787/v1/chat/completions" `
  -Headers @{ Authorization = "Bearer dev-local-key" } `
  -ContentType "application/json" `
  -Body $body
```

Expected:
- success if the local upstream is running and the provider model name is valid
- otherwise a `502` with `reference = <request-id>`

## Test 5: Unknown Model

```powershell
$bad = @{
  model = "does-not-exist"
  messages = @(@{ role = "user"; content = "test" })
} | ConvertTo-Json -Depth 5

Invoke-RestMethod -Method POST -Uri "http://127.0.0.1:8787/v1/chat/completions" `
  -Headers @{ Authorization = "Bearer dev-local-key" } `
  -ContentType "application/json" `
  -Body $bad
```

Expected:
- `404`
- error includes `Unknown model`

## Test 6: Zero-Cost Guardrail

```powershell
$limit = @{
  model = "qwen2.5-7b"
  messages = @(@{ role = "user"; content = "test" })
  max_tokens = 999999
} | ConvertTo-Json -Depth 5

Invoke-RestMethod -Method POST -Uri "http://127.0.0.1:8787/v1/chat/completions" `
  -Headers @{ Authorization = "Bearer dev-local-key" } `
  -ContentType "application/json" `
  -Body $limit
```

Expected:
- `400`
- error includes `max_tokens exceeds zero-cost mode limit`

## Test 7: MCP Disabled in Zero-Cost Mode

```powershell
$rpc = '{"jsonrpc":"2.0","id":"1","method":"tools/list","params":{}}'
curl -X POST "http://127.0.0.1:8787/mcp/filesystem/invoke" `
  -H "Authorization: Bearer dev-local-key" `
  -H "Content-Type: application/json" `
  -d $rpc
```

Expected:
- `403`
- error includes `MCP is disabled in zero-cost mode`

## Test 8: CORS Preflight

```powershell
curl -i -X OPTIONS "http://127.0.0.1:8787/v1/chat/completions"
```

Expected:
- `204 No Content`
- CORS headers are present

## Troubleshooting

- if a response includes `reference = <request-id>`, match it in the Wrangler terminal logs
- if chat calls fail with `Upstream request failed`, verify the upstream is running and the configured provider model name matches the upstream
