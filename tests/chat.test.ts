import { test } from "node:test";
import assert from "node:assert/strict";
import { client, sleep } from "./helpers.js";

test("basic chat completion with agnes-2.0-flash", async () => {
  const res = await client.chat({
    model: "agnes-2.0-flash",
    messages: [{ role: "user", content: "Reply with exactly: AGNES_OK" }],
    temperature: 0,
    max_tokens: 50,
  });
  assert.match(res.content, /AGNES_OK/i);
  assert.equal(res.streamed, false);
  assert.ok(res.usage && res.usage.total_tokens > 0, "usage should be reported");
});

test("multi-turn conversation preserves context", async () => {
  const res = await client.chat({
    model: "agnes-2.0-flash",
    messages: [
      { role: "system", content: "You are a helpful assistant." },
      { role: "user", content: "My favorite number is 42. Remember it." },
      { role: "assistant", content: "Got it, your favorite number is 42." },
      { role: "user", content: "What is my favorite number? Reply with only the number." },
    ],
    temperature: 0,
    max_tokens: 20,
  });
  assert.match(res.content, /42/);
});

test("streaming chat returns assembled text", async () => {
  const res = await client.chat({
    model: "agnes-2.0-flash",
    messages: [{ role: "user", content: "Count from 1 to 5 separated by commas." }],
    stream: true,
    temperature: 0,
    max_tokens: 60,
  });
  assert.equal(res.streamed, true);
  assert.ok(res.content.length > 0, "streamed content should not be empty");
  assert.match(res.content, /1/);
});

test("tool/function calling returns a tool call", async () => {
  const res = await client.chat({
    model: "agnes-2.0-flash",
    messages: [{ role: "user", content: "What is the weather in Singapore today?" }],
    tools: [
      {
        type: "function",
        function: {
          name: "get_weather",
          description: "Get the current weather for a location",
          parameters: {
            type: "object",
            properties: { location: { type: "string", description: "The city and country" } },
            required: ["location"],
          },
        },
      },
    ],
    temperature: 0,
    max_tokens: 200,
  });
  const raw = res.raw as { choices?: Array<{ message?: { tool_calls?: unknown[] } }> };
  const toolCalls = raw.choices?.[0]?.message?.tool_calls;
  assert.ok(Array.isArray(toolCalls) && toolCalls.length > 0, "model should emit a tool call");
});

test("thinking mode (chat_template_kwargs.enable_thinking) is accepted", async () => {
  await sleep(3500);
  const res = await client.chat({
    model: "agnes-2.0-flash",
    messages: [{ role: "user", content: "Write a one-line Python hello world." }],
    chat_template_kwargs: { enable_thinking: true },
    temperature: 0,
    max_tokens: 1024,
  } as Record<string, unknown>);
  assert.ok(res.content.length > 0, "thinking-mode response should not be empty");
  assert.match(res.content, /print|hello/i);
});

test("agnes-1.5-flash (deprecated) still responds", async () => {
  await sleep(3500);
  const res = await client.chat({
    model: "agnes-1.5-flash",
    messages: [{ role: "user", content: "Say hello in one word." }],
    temperature: 0,
    max_tokens: 20,
  });
  assert.ok(res.content.length > 0);
});
