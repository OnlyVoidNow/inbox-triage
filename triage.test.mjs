import assert from "node:assert/strict";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { server } from "./server.mjs";

let url;

before(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  url = `http://127.0.0.1:${server.address().port}/api/triage`;
});

after(() => new Promise(resolve => server.close(resolve)));

async function post(body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(3000),
  });
  return { code: response.status, data: await response.json() };
}

for (const body of ["", "{", "null", "[]", "{}", '{"text":null}', '{"text":42}',
                    '{"text":false}', '{"text":[]}', '{"text":{}}', '{"text":""}', '{"text":"  \\t\\n"}']) {
  test(`reject invalid input: ${JSON.stringify(body)}`, async () => {
    assert.deepEqual(await post(body), { code: 400, data: { status: "invalid_input" } });
  });
}

const draft = "Спасибо за обращение. Уточним детали заявки.";
for (const [text, topic] of [["Когда доставка?", "delivery"], ["  Какая цена?  ", "pricing"], ["Часы работы", "other"]]) {
  test(`return a usable draft for ${topic}`, async () => {
    assert.deepEqual(await post(JSON.stringify({ text })), {
      code: 200, data: { status: "ready", topic, draft },
    });
  });
}

for (const text of ["[error]", "[bad-json]", "[bad-topic]", "[empty-draft]", "[timeout]"]) {
  test(`fall back to manual review for ${text}`, async () => {
    const start = performance.now();
    const result = await post(JSON.stringify({ text }));
    const elapsed = performance.now() - start;
    assert.deepEqual(result, {
      code: 200, data: { status: "manual_review", topic: null, draft: null },
    });
    // Include HTTP and test runner overhead, but fail if we waited for the 1200 ms mock.
    if (text === "[timeout]") assert.ok(elapsed < 900, `Timeout took ${elapsed} ms`);
  });
}

test("a slow classification does not block or replace another result", async () => {
  const slow = post(JSON.stringify({ text: "[timeout]" }));
  const fast = await post(JSON.stringify({ text: "Цена?" }));
  assert.deepEqual(fast.data, { status: "ready", topic: "pricing", draft });
  assert.equal((await slow).data.status, "manual_review");
});
