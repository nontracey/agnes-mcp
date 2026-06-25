/**
 * Agnes AI API client.
 *
 * Implements the four core capabilities documented at https://agnes-ai.com/doc/overview :
 *   1. Text generation & reasoning  -> chat completions   (agnes-1.5-flash, agnes-2.0-flash)
 *   2. Image generation & editing   -> images generations  (agnes-image-2.0-flash, agnes-image-2.1-flash)
 *   3. Video & audio-video generation (async)              (agnes-video-v2.0)
 *   4. Multimodal understanding     -> chat with image_url (agnes-1.5-flash, agnes-2.0-flash)
 *
 * Base URL: https://apihub.agnes-ai.com/v1  (OpenAI-compatible)
 * Auth:     Authorization: Bearer <AGNES_API_KEY>
 */

export const AGNES_MODELS = {
  chat: ["agnes-2.0-flash", "agnes-1.5-flash"] as const,
  image: ["agnes-image-2.1-flash", "agnes-image-2.0-flash"] as const,
  video: ["agnes-video-v2.0"] as const,
} as const;

/** Model limits (from docs; context window is configurable up to 1M for agnes-2.0-flash). */
export const MODEL_LIMITS: Record<string, { context: number; maxOutput: number }> = {
  "agnes-2.0-flash": { context: 1_048_576, maxOutput: 65_536 },
  "agnes-1.5-flash": { context: 262_144, maxOutput: 65_536 },
};

const DEFAULT_BASE_URL = "https://apihub.agnes-ai.com/v1";

export class AgnesApiError extends Error {
  status: number;
  body: unknown;
  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.name = "AgnesApiError";
    this.status = status;
    this.body = body;
  }
}

export interface ChatMessageContentPart {
  type: "text" | "image_url";
  text?: string;
  image_url?: { url: string; detail?: "auto" | "low" | "high" };
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | ChatMessageContentPart[];
  name?: string;
  tool_call_id?: string;
  tool_calls?: unknown[];
}

export interface ChatTool {
  type: "function";
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  stream?: boolean;
  tools?: ChatTool[];
  tool_choice?: string | object;
  /** OpenAI-compatible extension to enable Thinking mode. */
  chat_template_kwargs?: { enable_thinking?: boolean };
  /** Anthropic-compatible extension to enable Thinking mode. */
  thinking?: { type: "enabled" | "disabled"; budget_tokens?: number };
  frequency_penalty?: number;
  presence_penalty?: number;
  repetition_penalty?: number;
  stop?: string | string[];
  seed?: number;
}

export interface ImageRequest {
  model: string;
  prompt: string;
  size: string;
  /** Input images (public URL or data URI) for image-to-image / multi-image. */
  image?: string[];
  /** "url" (default) or "b64_json". Placed in extra_body per docs. */
  response_format?: "url" | "b64_json";
  /** Top-level flag for text-to-image base64 output. */
  return_base64?: boolean;
  /** Free-form passthrough for advanced workflows. */
  extra_body?: Record<string, unknown>;
}

export interface VideoCreateRequest {
  model: string;
  prompt: string;
  /** Single image URL (image-to-video) or array (multi-image / keyframes). */
  image?: string | string[];
  /** Generation mode, e.g. "ti2vid" or "keyframes". */
  mode?: string;
  height?: number;
  width?: number;
  num_frames?: number;
  frame_rate?: number;
  num_inference_steps?: number;
  seed?: number;
  negative_prompt?: string;
  /** Passthrough merged into extra_body (extra_body.image, extra_body.mode, ...). */
  extra_body?: Record<string, unknown>;
}

export interface VideoQueryRequest {
  /** Query by video_id (recommended) or task_id (legacy). */
  video_id?: string;
  task_id?: string;
  /** Optional explicit model name for the query. */
  model_name?: string;
}

function hostFromBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/v1\/?$/, "");
}

export class AgnesClient {
  readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(apiKey?: string, baseUrl?: string) {
    this.apiKey = apiKey ?? process.env.AGNES_API_KEY ?? "";
    if (!this.apiKey) {
      throw new Error(
        "AGNES_API_KEY is not set. Provide it via constructor, env var, or .env file."
      );
    }
    this.baseUrl = (baseUrl ?? process.env.AGNES_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.apiKey}`,
      "Content-Type": "application/json",
    };
  }

  private async parseError(res: Response): Promise<AgnesApiError> {
    let body: unknown = null;
    const text = await res.text();
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    let msg = `Agnes API error ${res.status}`;
    if (body && typeof body === "object" && "error" in body) {
      const err = (body as Record<string, unknown>).error;
      if (err && typeof err === "object" && "message" in err) {
        msg = String((err as Record<string, unknown>).message);
      } else if (typeof err === "string") {
        msg = err;
      }
    } else if (typeof body === "string" && body) {
      msg = body;
    }
    return new AgnesApiError(msg, res.status, body);
  }

  /** HTTP statuses that are documented as transient and safe to retry. */
  private static RETRYABLE = new Set([408, 409, 425, 429, 500, 502, 503, 504, 520, 522, 524]);

  /**
   * Fetch with automatic retry + exponential backoff for transient errors
   * (429 capacity/cooldown, 5xx gateway blips, etc.), as recommended by the
   * Agnes error-code documentation.
   */
  private async fetchRetry(url: string, init: RequestInit, opts: { maxRetries?: number } = {}): Promise<Response> {
    const maxRetries = opts.maxRetries ?? 5;
    let lastErr: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const res = await fetch(url, init);
        if (res.ok || !AgnesClient.RETRYABLE.has(res.status)) return res;
        lastErr = await this.parseError(res);
      } catch (e) {
        lastErr = e;
      }
      if (attempt === maxRetries) break;
      const base = Math.min(16000, 1500 * Math.pow(2, attempt));
      const jitter = Math.floor(Math.random() * 500);
      await new Promise((r) => setTimeout(r, base + jitter));
    }
    if (lastErr instanceof AgnesApiError) throw lastErr;
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  /** GET /v1/models — list all available models. */
  async listModels(): Promise<{ data: Array<{ id: string; object: string; owned_by: string }>; object: string }> {
    const res = await this.fetchRetry(`${this.baseUrl}/models`, { headers: this.headers() });
    if (!res.ok) throw await this.parseError(res);
    return (await res.json()) as { data: Array<{ id: string; object: string; owned_by: string }>; object: string };
  }

  /**
   * POST /v1/chat/completions — text generation, reasoning, tools, thinking, streaming.
   * Supports up to 1M context for agnes-2.0-flash.
   * When stream=true, the SSE stream is consumed server-side and the assembled text is returned.
   */
  async chat(req: ChatRequest): Promise<{
    content: string;
    raw: unknown;
    streamed: boolean;
    usage?: Record<string, number>;
  }> {
    const body: Record<string, unknown> = { ...req };
    if (req.stream) {
      const res = await this.fetchRetry(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify(body),
      });
      if (!res.ok || !res.body) throw await this.parseError(res);
      return this.consumeStream(res.body);
    }
    const res = await this.fetchRetry(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await this.parseError(res);
    const json = (await res.json()) as Record<string, unknown>;
    const choices = json.choices as Array<Record<string, unknown>>;
    const message = choices?.[0]?.message as Record<string, unknown> | undefined;
    return {
      content: String(message?.content ?? ""),
      raw: json,
      streamed: false,
      usage: json.usage as Record<string, number> | undefined,
    };
  }

  private async consumeStream(stream: ReadableStream<Uint8Array>): Promise<{
    content: string;
    raw: unknown;
    streamed: boolean;
    usage?: Record<string, number>;
  }> {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let content = "";
    let usage: Record<string, number> | undefined;
    let rawChunks: unknown[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (data === "[DONE]") continue;
        try {
          const chunk = JSON.parse(data);
          rawChunks.push(chunk);
          const choices = chunk.choices as Array<Record<string, unknown>>;
          const delta = choices?.[0]?.delta as Record<string, unknown> | undefined;
          if (delta && typeof delta.content === "string") content += delta.content;
          if (chunk.usage) usage = chunk.usage as Record<string, number>;
        } catch {
          // ignore malformed keep-alive lines
        }
      }
    }
    return { content, raw: rawChunks, streamed: true, usage };
  }

  /** POST /v1/images/generations — text-to-image and image-to-image. */
  async image(req: ImageRequest): Promise<{
    data: Array<{ url?: string | null; b64_json?: string | null; revised_prompt?: string | null }>;
    raw: unknown;
  }> {
    const body: Record<string, unknown> = { model: req.model, prompt: req.prompt, size: req.size };
    const extra: Record<string, unknown> = { ...(req.extra_body ?? {}) };

    // return_base64=true is a documented shortcut, but the gateway only honours
    // extra_body.response_format="b64_json" for actual base64 data. Normalize here.
    const responseFormat = req.return_base64 ? "b64_json" : (req.response_format ?? "url");
    extra.response_format = responseFormat;

    if (req.image && req.image.length > 0) {
      // Image-to-image: place input images in extra_body (per Agnes docs).
      extra.image = req.image;
    }
    body.extra_body = extra;

    const res = await this.fetchRetry(`${this.baseUrl}/images/generations`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await this.parseError(res);
    const json = (await res.json()) as Record<string, unknown>;
    return {
      data: json.data as Array<{ url?: string | null; b64_json?: string | null; revised_prompt?: string | null }>,
      raw: json,
    };
  }

  /** POST /v1/videos — create an asynchronous video generation task. */
  async createVideo(req: VideoCreateRequest): Promise<Record<string, unknown>> {
    const body: Record<string, unknown> = { model: req.model, prompt: req.prompt };
    if (req.height !== undefined) body.height = req.height;
    if (req.width !== undefined) body.width = req.width;
    if (req.num_frames !== undefined) body.num_frames = req.num_frames;
    if (req.frame_rate !== undefined) body.frame_rate = req.frame_rate;
    if (req.num_inference_steps !== undefined) body.num_inference_steps = req.num_inference_steps;
    if (req.seed !== undefined) body.seed = req.seed;
    if (req.negative_prompt !== undefined) body.negative_prompt = req.negative_prompt;

    const extra: Record<string, unknown> = { ...(req.extra_body ?? {}) };
    if (req.image !== undefined) {
      if (Array.isArray(req.image)) {
        extra.image = req.image;
      } else {
        body.image = req.image;
      }
    }
    if (req.mode !== undefined) extra.mode = req.mode;
    if (Object.keys(extra).length > 0) body.extra_body = extra;

    const res = await this.fetchRetry(`${this.baseUrl}/videos`, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await this.parseError(res);
    return (await res.json()) as Record<string, unknown>;
  }

  /**
   * Query a video task result.
   * Recommended: by video_id -> GET https://apihub.agnes-ai.com/agnesapi?video_id=<id>
   * Legacy:    by task_id  -> GET https://apihub.agnes-ai.com/v1/videos/<task_id>
   */
  async queryVideo(req: VideoQueryRequest): Promise<Record<string, unknown>> {
    if (req.video_id) {
      const host = hostFromBaseUrl(this.baseUrl);
      const url = new URL(`${host}/agnesapi`);
      url.searchParams.set("video_id", req.video_id);
      if (req.model_name) url.searchParams.set("model_name", req.model_name);
      const res = await this.fetchRetry(url.toString(), { headers: this.headers() });
      if (!res.ok) throw await this.parseError(res);
      return (await res.json()) as Record<string, unknown>;
    }
    if (req.task_id) {
      const res = await this.fetchRetry(`${this.baseUrl}/videos/${req.task_id}`, { headers: this.headers() });
      if (!res.ok) throw await this.parseError(res);
      return (await res.json()) as Record<string, unknown>;
    }
    throw new Error("queryVideo requires either video_id or task_id.");
  }

  /**
   * Poll a video task until it reaches a terminal state (completed/failed) or times out.
   * Returns the final result. `onProgress` is invoked on each non-terminal poll.
   */
  async waitForVideo(
    video_id: string,
    opts?: { model_name?: string; intervalMs?: number; timeoutMs?: number; onProgress?: (p: Record<string, unknown>) => void }
  ): Promise<Record<string, unknown>> {
    const interval = opts?.intervalMs ?? 5000;
    const timeout = opts?.timeoutMs ?? 600_000;
    const start = Date.now();
    for (;;) {
      const res = await this.queryVideo({ video_id, model_name: opts?.model_name });
      const status = String(res.status ?? "");
      opts?.onProgress?.(res);
      if (status === "completed" || status === "failed") return res;
      if (Date.now() - start > timeout) {
        throw new Error(`Video task ${video_id} timed out after ${timeout}ms (last status: ${status})`);
      }
      await new Promise((r) => setTimeout(r, interval));
    }
  }
}
