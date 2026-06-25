/**
 * MCP tool definitions for the Agnes AI API.
 *
 * Maps the four documented core capabilities to MCP tools:
 *   1. agnes_chat        — Text generation & reasoning  (agnes-2.0-flash, agnes-1.5-flash)
 *   2. agnes_image       — Image generation & editing   (agnes-image-2.1-flash, agnes-image-2.0-flash)
 *   3. agnes_video_*     — Video & audio-video generation, async (agnes-video-v2.0)
 *   4. agnes_vision      — Multimodal understanding     (agnes-2.0-flash, agnes-1.5-flash)
 * Plus agnes_models to list every available model.
 *
 * Every configurable parameter from the official docs is exposed.
 * Notable highlights requested: up to 1M-token context (max_tokens bound = 1,048,576)
 * and up to 4K video resolution (width/height bound = 3840).
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { AgnesClient, AGNES_MODELS, MODEL_LIMITS } from "./client.js";

const CHAT_MODELS = AGNES_MODELS.chat;
const IMAGE_MODELS = AGNES_MODELS.image;
const VIDEO_MODELS = AGNES_MODELS.video;

const ContentPartSchema = z.object({
  type: z.enum(["text", "image_url"]),
  text: z.string().optional(),
  image_url: z
    .object({
      url: z.string().describe("Public image URL or data:image/...;base64,... URI"),
      detail: z.enum(["auto", "low", "high"]).optional(),
    })
    .optional(),
});

const MessageSchema = z.object({
  role: z.enum(["system", "user", "assistant", "tool"]),
  content: z.union([z.string(), z.array(ContentPartSchema)]).describe(
    "Plain text, or an array of {type:'text'|'image_url'} blocks for multimodal input."
  ),
  name: z.string().optional(),
  tool_call_id: z.string().optional(),
});

const ToolSchema = z.object({
  type: z.literal("function"),
  function: z.object({
    name: z.string(),
    description: z.string().optional(),
    parameters: z.record(z.unknown()).optional(),
  }),
});

function json(obj: unknown): string {
  return typeof obj === "string" ? obj : JSON.stringify(obj, null, 2);
}

export function registerTools(server: McpServer, client: AgnesClient): void {
  // ───────────────────────────── agnes_models ─────────────────────────────
  server.tool(
    "agnes_models",
    "List all available Agnes AI models (text/chat, image, video) with their limits. Useful to discover model names before calling the other tools.",
    {},
    async () => {
      const res = await client.listModels();
      const rows = (res.data ?? []).map((m) => {
        const lim = MODEL_LIMITS[m.id];
        return `- ${m.id}${lim ? ` (context ${lim.context >= 1048576 ? "1M" : lim.context / 1024 + "K"}, max output ${lim.maxOutput / 1024}K)` : ""}`;
      });
      const text = [
        "Available Agnes AI models:",
        ...rows,
        "",
        "Categories:",
        `  Chat/text : ${CHAT_MODELS.join(", ")}`,
        `  Image     : ${IMAGE_MODELS.join(", ")}`,
        `  Video     : ${VIDEO_MODELS.join(", ")}`,
      ].join("\n");
      return { content: [{ type: "text", text }] };
    }
  );

  // ───────────────────────────── agnes_chat ─────────────────────────────
  server.tool(
    "agnes_chat",
    `Capability 1 — Text generation & reasoning. OpenAI-compatible chat completions.
Supports multi-turn conversation, system prompts, tool/function calling, streaming, and Thinking mode.
Models: ${CHAT_MODELS.join(", ")}. agnes-2.0-flash supports up to 1M-token context (set max_tokens up to 1048576).
Vision is also available here by passing image_url content parts; use agnes_vision for a simpler image-understanding interface.`,
    {
      model: z.enum(CHAT_MODELS).default("agnes-2.0-flash").describe("Chat model name."),
      messages: z.array(MessageSchema).min(1).describe("Conversation messages (system/user/assistant/tool)."),
      temperature: z.number().min(0).max(2).optional().describe("Sampling randomness. Lower = more deterministic."),
      top_p: z.number().min(0).max(1).optional().describe("Nucleus sampling probability."),
      max_tokens: z
        .number()
        .int()
        .min(1)
        .max(1_048_576)
        .optional()
        .describe("Max output tokens. agnes-2.0-flash supports a 1M context window; bound here is 1,048,576."),
      stream: z.boolean().optional().describe("Enable SSE streaming (consumed server-side, full text returned)."),
      tools: z.array(ToolSchema).optional().describe("Tool/function definitions for agent workflows."),
      tool_choice: z.union([z.string(), z.record(z.unknown())]).optional().describe("How the model uses tools."),
      enable_thinking: z
        .boolean()
        .optional()
        .describe("Enable Thinking mode via chat_template_kwargs.enable_thinking (OpenAI-compatible)."),
      thinking_budget: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("Anthropic-compatible thinking budget_tokens (implies thinking.type='enabled'). Recommended: 2048+."),
      frequency_penalty: z.number().optional().describe("Reduce repetition (agnes-1.5-flash)."),
      presence_penalty: z.number().optional().describe("Encourage new topics (agnes-1.5-flash)."),
      repetition_penalty: z.number().optional().describe("Repetition control coefficient (agnes-1.5-flash)."),
      stop: z.union([z.string(), z.array(z.string())]).optional().describe("Custom stop sequences (agnes-1.5-flash)."),
      seed: z.number().int().optional().describe("Random seed for reproducibility (agnes-1.5-flash)."),
    },
    async (params) => {
      const req: Record<string, unknown> = {
        model: params.model,
        messages: params.messages,
      };
      const opt: Array<[string, unknown]> = [
        ["temperature", params.temperature],
        ["top_p", params.top_p],
        ["max_tokens", params.max_tokens],
        ["stream", params.stream],
        ["tools", params.tools],
        ["tool_choice", params.tool_choice],
        ["frequency_penalty", params.frequency_penalty],
        ["presence_penalty", params.presence_penalty],
        ["repetition_penalty", params.repetition_penalty],
        ["stop", params.stop],
        ["seed", params.seed],
      ];
      for (const [k, v] of opt) if (v !== undefined) req[k] = v;

      if (params.enable_thinking !== undefined) {
        req.chat_template_kwargs = { enable_thinking: params.enable_thinking };
      }
      if (params.thinking_budget !== undefined) {
        req.thinking = { type: "enabled", budget_tokens: params.thinking_budget };
      }

      const result = await client.chat(req as unknown as Parameters<typeof client.chat>[0]);
      const header = result.streamed ? "[streamed]\n" : "";
      const usageLine = result.usage ? `\n\n--- usage: ${json(result.usage)}` : "";
      return { content: [{ type: "text", text: header + result.content + usageLine }] };
    }
  );

  // ───────────────────────────── agnes_vision ─────────────────────────────
  server.tool(
    "agnes_vision",
    `Capability 4 — Multimodal understanding. Send one or more images (public URLs or data URIs) plus a text instruction and the model describes, analyzes, OCRs, or answers questions about the visual content.
Models: ${CHAT_MODELS.join(", ")} (both accept image_url input).`,
    {
      model: z.enum(CHAT_MODELS).default("agnes-2.0-flash").describe("Vision-capable chat model."),
      images: z
        .array(z.string())
        .min(1)
        .describe("One or more publicly accessible image URLs or data:image/...;base64,... URIs."),
      instruction: z.string().default("Describe the content of this image.").describe("What to do with the image(s)."),
      system: z.string().optional().describe("Optional system prompt."),
      temperature: z.number().min(0).max(2).optional(),
      max_tokens: z.number().int().min(1).max(1_048_576).optional().describe("Max output tokens (up to 1M context)."),
      stream: z.boolean().optional(),
    },
    async (params) => {
      const messages = [];
      if (params.system) messages.push({ role: "system" as const, content: params.system });
      const content = [
        { type: "text" as const, text: params.instruction },
        ...params.images.map((url) => ({ type: "image_url" as const, image_url: { url } })),
      ];
      messages.push({ role: "user" as const, content });
      const result = await client.chat({
        model: params.model,
        messages,
        temperature: params.temperature,
        max_tokens: params.max_tokens,
        stream: params.stream,
      });
      const usageLine = result.usage ? `\n\n--- usage: ${json(result.usage)}` : "";
      return { content: [{ type: "text", text: result.content + usageLine }] };
    }
  );

  // ───────────────────────────── agnes_image ─────────────────────────────
  server.tool(
    "agnes_image",
    `Capability 2 — Image generation & editing. Text-to-Image and Image-to-Image (edit/transform/multi-image compose).
Models: ${IMAGE_MODELS.join(", ")}.
Required: model, prompt, size. For image-to-image, pass 'image' (array of public URLs or data URIs).
Note: image dimensions must be multiples of 16. Put response_format inside extra_body (handled automatically here).`,
    {
      model: z.enum(IMAGE_MODELS).default("agnes-image-2.1-flash").describe("Image model name."),
      prompt: z.string().describe("Text prompt describing the desired image or edit instruction."),
      size: z
        .string()
        .default("1024x1024")
        .describe("Output size, e.g. 1024x1024, 1024x768, 768x1024. Must be multiples of 16."),
      image: z
        .array(z.string())
        .optional()
        .describe("Input images (public URL or data:image/...;base64,... URI) for image-to-image / multi-image."),
      response_format: z
        .enum(["url", "b64_json"])
        .default("url")
        .describe("Output format. url (default) or b64_json."),
      return_base64: z
        .boolean()
        .optional()
        .describe("Text-to-image only: top-level flag to return base64 (alternative to response_format=b64_json)."),
      extra_body: z
        .record(z.unknown())
        .optional()
        .describe("Free-form advanced parameters merged into extra_body."),
    },
    async (params) => {
      const result = await client.image({
        model: params.model,
        prompt: params.prompt,
        size: params.size,
        image: params.image,
        response_format: params.response_format,
        return_base64: params.return_base64,
        extra_body: params.extra_body,
      });
      const items = (result.data ?? []).map((d, i) => {
        if (d.url) return `image[${i}] url: ${d.url}`;
        if (d.b64_json) return `image[${i}] b64_json: ${d.b64_json.slice(0, 64)}... (${d.b64_json.length} chars)`;
        return `image[${i}] (empty)`;
      });
      const text = ["Image generation result:", ...items, "", "--- raw:", json(result.raw)].join("\n");
      return { content: [{ type: "text", text }] };
    }
  );

  // ───────────────────────── agnes_video_create ─────────────────────────
  server.tool(
    "agnes_video_create",
    `Capability 3 — Video & audio-video generation (async). Create a video task from text, a single image, multiple images, or keyframes.
Model: ${VIDEO_MODELS.join(", ")}.
Returns task_id and video_id. Poll the result with agnes_video_query or agnes_video_wait.
Highlights: width/height accept up to 4K (3840). Video dimensions must be multiples of 64. num_frames ≤ 441 and must equal 8n+1 (e.g. 81, 121, 161, 241, 441). frame_rate 1–60. seconds = num_frames / frame_rate.`,
    {
      model: z.enum(VIDEO_MODELS).default("agnes-video-v2.0").describe("Video model name."),
      prompt: z.string().describe("Textual description of the desired video."),
      image: z
        .union([z.string(), z.array(z.string())])
        .optional()
        .describe("Single image URL (image-to-video) or array (multi-image / keyframes)."),
      mode: z
        .string()
        .optional()
        .describe("Generation mode, e.g. 'ti2vid' or 'keyframes' (placed in extra_body.mode)."),
      height: z
        .number()
        .int()
        .min(64)
        .max(3840)
        .optional()
        .describe("Video height (multiples of 64). Up to 4K (3840). Default 768."),
      width: z
        .number()
        .int()
        .min(64)
        .max(3840)
        .optional()
        .describe("Video width (multiples of 64). Up to 4K (3840). Default 1152."),
      num_frames: z
        .number()
        .int()
        .min(1)
        .max(441)
        .optional()
        .describe("Total frames. Must be ≤ 441 and equal 8n+1 (81,121,161,241,441)."),
      frame_rate: z.number().min(1).max(60).optional().describe("FPS, 1–60. Default ~24."),
      num_inference_steps: z.number().int().optional().describe("Number of inference steps."),
      seed: z.number().int().optional().describe("Random seed for reproducibility."),
      negative_prompt: z.string().optional().describe("Describe content to avoid."),
      extra_body: z
        .record(z.unknown())
        .optional()
        .describe("Advanced passthrough merged into extra_body (e.g. image[], mode)."),
    },
    async (params) => {
      const result = await client.createVideo({
        model: params.model,
        prompt: params.prompt,
        image: params.image,
        mode: params.mode,
        height: params.height,
        width: params.width,
        num_frames: params.num_frames,
        frame_rate: params.frame_rate,
        num_inference_steps: params.num_inference_steps,
        seed: params.seed,
        negative_prompt: params.negative_prompt,
        extra_body: params.extra_body,
      });
      const text = [
        "Video task created (async).",
        `task_id  : ${result.task_id ?? result.id ?? "(none)"}`,
        `video_id : ${result.video_id ?? "(none)"}`,
        `status   : ${result.status ?? "(unknown)"}`,
        `size     : ${result.size ?? "(unknown)"}`,
        `seconds  : ${result.seconds ?? "(unknown)"}`,
        "",
        "Poll with agnes_video_query { video_id } or agnes_video_wait { video_id }.",
        "",
        "--- raw:",
        json(result),
      ].join("\n");
      return { content: [{ type: "text", text }] };
    }
  );

  // ───────────────────────── agnes_video_query ─────────────────────────
  server.tool(
    "agnes_video_query",
    "Query the status/result of an async video task. Recommended: pass video_id (returned by agnes_video_create). Legacy: pass task_id. When status is 'completed', the final video URL is in remixed_from_video_id.",
    {
      video_id: z.string().optional().describe("Recommended: the video_id from create response."),
      task_id: z.string().optional().describe("Legacy: the task_id from create response."),
      model_name: z.string().optional().describe("Explicit model name for the query (overrides default)."),
    },
    async (params) => {
      const result = await client.queryVideo({
        video_id: params.video_id,
        task_id: params.task_id,
        model_name: params.model_name,
      });
      const text = [
        "Video task status:",
        `status        : ${result.status ?? "(unknown)"}`,
        `progress      : ${result.progress ?? 0}%`,
        `size          : ${result.size ?? "(unknown)"}`,
        `seconds       : ${result.seconds ?? "(unknown)"}`,
        `video_url     : ${result.remixed_from_video_id ?? "(not ready yet)"}`,
        `error         : ${result.error ?? "none"}`,
        "",
        "--- raw:",
        json(result),
      ].join("\n");
      return { content: [{ type: "text", text }] };
    }
  );

  // ───────────────────────── agnes_video_wait ─────────────────────────
  server.tool(
    "agnes_video_wait",
    "Poll an async video task (by video_id) until it reaches a terminal state (completed/failed) or times out. Returns the final result including the video URL when completed. Video generation can take tens of seconds to minutes.",
    {
      video_id: z.string().describe("The video_id returned by agnes_video_create."),
      model_name: z.string().optional(),
      interval_ms: z.number().int().min(1000).max(60000).optional().describe("Poll interval in ms. Default 5000."),
      timeout_ms: z.number().int().min(10000).max(3600000).optional().describe("Max wait in ms. Default 600000 (10 min)."),
    },
    async (params) => {
      const result = await client.waitForVideo(params.video_id, {
        model_name: params.model_name,
        intervalMs: params.interval_ms,
        timeoutMs: params.timeout_ms,
      });
      const text = [
        `Video task finished: ${result.status}`,
        `video_url : ${result.remixed_from_video_id ?? "(none)"}`,
        `size      : ${result.size ?? "(unknown)"}`,
        `seconds   : ${result.seconds ?? "(unknown)"}`,
        `error     : ${result.error ?? "none"}`,
        "",
        "--- raw:",
        json(result),
      ].join("\n");
      return { content: [{ type: "text", text }] };
    }
  );
}
