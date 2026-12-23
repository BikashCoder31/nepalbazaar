// Preload only in the disposable packaged Help server. Never forward a request.
import assert from 'node:assert/strict';

assert.equal(process.env.HOST, '127.0.0.1');
assert.equal(process.env.HASTABAZAAR_SUPPORT_AI_API_KEY, 'offline-help-fixture');
let calls = 0;
globalThis.fetch = async (url, init) => {
  // Count even rejected calls. Help can catch a failed request and return a fallback.
  calls++;
  assert.ok(calls <= 3, 'Unexpected request while AI is off, paused or handling private text');
  assert.equal(url, 'https://api.openai.com/v1/responses');
  assert.equal(init.method, 'POST');
  assert.equal(new Headers(init.headers).get('authorization'), 'Bearer offline-help-fixture');
  const body = JSON.parse(init.body);
  assert.equal(body.model, 'offline-help-model');
  assert.equal(body.store, false);
  assert.equal(body.input, 'Where do I see delivery charges?');
  assert.match(body.instructions, /delivery charges/i);
  if (calls === 1) {
    return Response.json({ status: 'completed', output: [{ type: 'message', role: 'assistant',
      content: [{ type: 'output_text', text: 'Check the delivery charge at checkout.' }] }] });
  }
  return Response.json({ error: { code: calls === 2 ? 'rate_limit_exceeded' : 'insufficient_quota' } },
    { status: 429, headers: { 'Retry-After': '60' } });
};
