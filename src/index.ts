#!/usr/bin/env node
/**
 * Agnes AI MCP server (stdio transport).
 *
 * Exposes the Agnes AI API (https://agnes-ai.com/doc/overview) as MCP tools:
 *   agnes_models, agnes_chat, agnes_vision, agnes_image,
 *   agnes_video_create, agnes_video_query, agnes_video_wait
 *
 * Configuration (env / .env):
 *   AGNES_API_KEY   (required) — your Agnes AI API key
 *   AGNES_BASE_URL  (optional) — default https://apihub.agnes-ai.com/v1
 */
import "dotenv/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { AgnesClient } from "./client.js";
import { registerTools } from "./tools.js";

async function main(): Promise<void> {
  const client = new AgnesClient();
  const server = new McpServer({
    name: "agnes-mcp",
    version: "1.0.0",
  });

  registerTools(server, client);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  // eslint-disable-next-line no-console
  console.error(`[agnes-mcp] connected · base=${client.baseUrl} · tools=7`);
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("[agnes-mcp] fatal:", err);
  process.exit(1);
});
