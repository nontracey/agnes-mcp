import { test } from "node:test";
import assert from "node:assert/strict";
import { client, sleep } from "./helpers.js";

test("text-to-image returns a URL (agnes-image-2.1-flash)", async () => {
  const res = await client.image({
    model: "agnes-image-2.1-flash",
    prompt: "A luminous floating city above a misty canyon at sunrise, cinematic realism",
    size: "1024x768",
    response_format: "url",
  });
  assert.ok(res.data && res.data.length > 0);
  assert.ok(res.data[0].url, "should return a url");
  assert.match(res.data[0].url, /^https?:\/\//);
});

test("text-to-image returns base64 when return_base64=true", async () => {
  await sleep(3500);
  const res = await client.image({
    model: "agnes-image-2.1-flash",
    prompt: "A clean product photo of a glass cube on a white studio background",
    size: "1024x1024",
    return_base64: true,
  });
  assert.ok(res.data && res.data.length > 0);
  const b64 = res.data[0].b64_json;
  assert.ok(typeof b64 === "string" && b64.length > 100, "should return base64 data");
});

test("image-to-image transforms an input image", async () => {
  await sleep(3500);
  // 1. generate a source image
  const src = await client.image({
    model: "agnes-image-2.1-flash",
    prompt: "A daytime city street with buildings and clear sky",
    size: "1024x768",
    response_format: "url",
  });
  const srcUrl = src.data?.[0]?.url;
  assert.ok(srcUrl, "source image URL required");

  await sleep(3500);
  // 2. edit it
  const res = await client.image({
    model: "agnes-image-2.1-flash",
    prompt: "Transform the scene into a rain-soaked cyberpunk night with neon reflections while preserving the original composition",
    size: "1024x768",
    image: [srcUrl],
    response_format: "url",
  });
  assert.ok(res.data && res.data.length > 0);
  assert.ok(res.data[0].url, "edited image should return a url");
});

test("agnes-image-2.0-flash text-to-image works", async () => {
  await sleep(3500);
  const res = await client.image({
    model: "agnes-image-2.0-flash",
    prompt: "A friendly cartoon robot waving, flat illustration",
    size: "1024x1024",
    response_format: "url",
  });
  assert.ok(res.data && res.data.length > 0);
  assert.ok(res.data[0].url);
});
