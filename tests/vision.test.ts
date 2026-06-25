import { test } from "node:test";
import assert from "node:assert/strict";
import { client, sleep } from "./helpers.js";

test("image understanding via agnes-2.0-flash identifies generated subject", async () => {
  // Generate a distinct image, then ask the model to identify it.
  const img = await client.image({
    model: "agnes-image-2.1-flash",
    prompt: "A single bright red apple on a plain white background, studio photo, centered",
    size: "1024x1024",
    response_format: "url",
  });
  const url = img.data?.[0]?.url;
  assert.ok(url, "image URL should be returned");

  await sleep(3500);
  const res = await client.chat({
    model: "agnes-2.0-flash",
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "What object is in this image? Reply with a single word." },
          { type: "image_url", image_url: { url } },
        ],
      },
    ],
    temperature: 0,
    max_tokens: 20,
  });
  assert.match(res.content.toLowerCase(), /apple/);
});

test("agnes_vision-style multi-content request works", async () => {
  await sleep(3500);
  const res = await client.chat({
    model: "agnes-2.0-flash",
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "Is this image mostly white or colorful? Reply with one word." },
          {
            type: "image_url",
            image_url: {
              url: "https://platform-outputs.agnes-ai.space/images/t2i/9ed2d8f7e66f4b4dbf46b4940978dcac.png",
            },
          },
        ],
      },
    ],
    temperature: 0,
    max_tokens: 20,
  });
  assert.ok(res.content.length > 0);
});
