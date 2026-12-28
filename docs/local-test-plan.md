# Local Test Plan

This guide verifies the Worker locally with `wrangler dev`.

This is a local-only test plan:
- it does not require a deployed Worker in Cloudflare
- it does not require Cloudflare secrets to exist yet
- failures at this stage should be treated as local config, local runtime, or local upstream issues

## Prerequisites

- `npm install` has been run
- `.dev.vars` exists before starting `wrangler dev` if you need local secrets such as `MODEL_REGISTRY_JSON`
- local upstream is running if you want chat completions to succeed
- Cloudflare deployment is not required for any step in this document

## Local Secrets Check

Confirm the local secrets file exists before starting the Worker:

```powershell
Test-Path -LiteralPath '.dev.vars' -PathType Leaf
```

Expected:
- PowerShell returns `True` when the file exists.
- Set `MODEL_REGISTRY_JSON` if your tests need custom model aliases.

Important:
- if you create or change `.dev.vars`, stop and restart `npm run dev`
- `wrangler dev` will not automatically reload secrets that were added after startup

## Start the Worker

```powershell
npm run dev
```

Expected:
- local server starts on `http://127.0.0.1:8787`
- if `.dev.vars` was created or changed, this must be a fresh start of the dev server

At startup, also check the Wrangler console:
- the interactive menu (`b`, `d`, `l`, `c`, `x`) is normal Wrangler local-dev behavior
- this menu is not part of your Worker API
- verify the local bindings shown by Wrangler match your expected config

Important:
- browser-driven requests such as `GET /`, `GET /favicon.ico`, or `GET /docs` may appear in the logs
- these are normal local browser requests, not proof that your API is broken
- because your Worker protects most routes, these often return `401` during local development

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
- response contains the built-in aliases and any aliases from the active registry

If you do not see the custom alias you expect:
- stop here
- verify `.dev.vars` exists
- verify `MODEL_REGISTRY_JSON` is present and valid
- verify Wrangler was restarted after `.dev.vars` was created or changed
- verify the running Worker actually loaded the expected local bindings
- restart `npm run dev`
- re-run this test before attempting chat tests

## Test 4: Successful Chat Request

```powershell
$body = @{
  model = "qwen2.5-coder-32b"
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

Do not continue with this test until `GET /v1/models` returns the model alias you plan to use.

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

Run `npm test` with Node.js 22.18+ to verify omitted and explicit completion limits using mocked providers. The manual request below checks that a running Worker rejects an over-limit request.

```powershell
$limit = @{
  model = "qwen2.5-coder-32b"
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

## Test 7: MCP Server Discovery

```powershell
Invoke-RestMethod -Method GET -Uri "http://127.0.0.1:8787/mcp/servers" `
  -Headers @{ Authorization = "Bearer dev-local-key" } | ConvertTo-Json -Depth 10
```

Expected:
- `200 OK`
- response contains configured MCP server aliases

If `data` is empty:
- verify `MCP_SERVERS_JSON` is set locally or in the deployed environment you are testing
- verify `ZERO_COST_DISABLE_MCP` is `false`

## Test 8: MCP Tool Discovery

```powershell
$rpc = @{
  jsonrpc = "2.0"
  id = "1"
  method = "tools/list"
  params = @{}
} | ConvertTo-Json -Depth 10

Invoke-RestMethod -Method POST -Uri "http://127.0.0.1:8787/mcp/utility/invoke" `
  -Headers @{ Authorization = "Bearer dev-local-key" } `
  -ContentType "application/json" `
  -Body $rpc | ConvertTo-Json -Depth 10
```

Expected:
- `200 OK`
- response contains `time_now`, `echo`, and `worker_info`

## Test 9: CORS Preflight

```powershell
curl -i -X OPTIONS "http://127.0.0.1:8787/v1/chat/completions"
```

Expected:
- `204 No Content`
- CORS headers are present

## Troubleshooting

- this plan is for local `wrangler dev` only; nothing needs to exist in Cloudflare yet
- if a response includes `reference = <request-id>`, match it in the Wrangler terminal logs
- if `/v1/models` returns `[]`, the local model registry was not loaded into the running Worker process
- if chat calls fail with `Upstream request failed`, verify the upstream is running and the configured provider model name matches the upstream
