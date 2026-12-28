import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.ts";

const env = {
  API_KEYS: "test-key",
  ZERO_COST_ALLOWED_PROVIDERS: "workers-ai,openai-compatible",
  ZERO_COST_MAX_OUTPUT_TOKENS: "64",
  MODEL_REGISTRY_JSON: JSON.stringify({
    compatible: { provider: "openai-compatible", providerModel: "mock-model", baseUrl: "https://example.test/v1" }
  })
};

function chat(model, limits = {}, overrides = {}) {
  const body = { model, messages: [{ role: "user", content: "Hello" }], ...limits };
  return worker.fetch(new Request("https://gateway.example.test/v1/chat/completions", {
    method: "POST",
    headers: { authorization: "Bearer test-key", "content-type": "application/json" },
    body: JSON.stringify(body)
  }), { ...env, ...overrides });
}

test("defaults omitted limits for the Workers AI binding", async (t) => {
  const AI = { run: t.mock.fn(async () => ({ response: "Hi" })) };
  const response = await chat("llama3.1-8b", {}, { AI });
  assert.equal(response.status, 200);
  assert.equal(AI.run.mock.calls[0].arguments[1].max_tokens, 64);
});

test("defaults omitted limits for the compatible upstream and preserves explicit ones", async (t) => {
  const upstream = t.mock.method(globalThis, "fetch", async () => Response.json({ choices: [] }));
  assert.equal((await chat("compatible")).status, 200);
  assert.equal((await chat("compatible", { max_completion_tokens: 32 })).status, 200);
  assert.equal((await chat("compatible", {}, { ZERO_COST_MODE: "false" })).status, 200);

  const bodies = upstream.mock.calls.map(call => JSON.parse(call.arguments[1].body));
  assert.equal(bodies[0].max_tokens, 64);
  assert.equal(bodies[1].max_completion_tokens, 32);
  assert.equal(bodies[1].max_tokens, undefined);
  assert.equal(bodies[2].max_tokens, undefined);
});

test("rejects invalid and over-limit values before reaching either provider", async (t) => {
  const upstream = t.mock.method(globalThis, "fetch", async () => Response.json({ choices: [] }));
  const AI = { run: t.mock.fn(async () => ({ response: "Hi" })) };
  const overLimit = await chat("compatible", { max_completion_tokens: 65 });
  assert.equal(overLimit.status, 400);
  assert.match((await overLimit.json()).error, /max_completion_tokens exceeds/);
  assert.equal((await chat("llama3.1-8b", { max_tokens: 65 }, { AI })).status, 400);
  assert.equal((await chat("llama3.1-8b", { max_tokens: 0 }, { AI })).status, 400);
  assert.equal(upstream.mock.callCount(), 0);
  assert.equal(AI.run.mock.callCount(), 0);
});
