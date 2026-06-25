import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.resolve(__dirname, "../dist/index.js");

async function withClient(fn: (c: Client) => Promise<void>): Promise<void> {
  const transport = new StdioClientTransport({
    command: "node",
    args: [serverPath],
  });
  const client = new Client({ name: "agnes-mcp-test", version: "1.0.0" });
  await client.connect(transport);
  try {
    await fn(client);
  } finally {
    await client.close();
  }
}

test("server exposes all 7 tools", { timeout: 60_000 }, async () => {
  await withClient(async (client) => {
    const tools = await client.listTools();
    const names = tools.tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      "agnes_chat",
      "agnes_image",
      "agnes_models",
      "agnes_video_create",
      "agnes_video_query",
      "agnes_video_wait",
      "agnes_vision",
    ]);
  });
});

test("agnes_chat tool works end-to-end through the MCP protocol", { timeout: 90_000 }, async () => {
  await withClient(async (client) => {
    const result = await client.callTool({
      name: "agnes_chat",
      arguments: {
        model: "agnes-2.0-flash",
        messages: [{ role: "user", content: "Reply with exactly: MCP_OK" }],
        temperature: 0,
        max_tokens: 50,
      },
    });
    const text = (result.content as Array<{ type: string; text?: string }>)
      .map((c) => c.text ?? "")
      .join("");
    assert.match(text, /MCP_OK/i);
  });
});

test("agnes_models tool lists models through the MCP protocol", { timeout: 60_000 }, async () => {
  await withClient(async (client) => {
    const result = await client.callTool({ name: "agnes_models", arguments: {} });
    const text = (result.content as Array<{ type: string; text?: string }>)
      .map((c) => c.text ?? "")
      .join("");
    assert.match(text, /agnes-2\.0-flash/);
    assert.match(text, /agnes-image-2\.1-flash/);
    assert.match(text, /agnes-video-v2\.0/);
  });
});
