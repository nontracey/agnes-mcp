import { test } from "node:test";
import assert from "node:assert/strict";
import { client, sleep } from "./helpers.js";

test("create a text-to-video task and receive task_id + video_id", async () => {
  const res = await client.createVideo({
    model: "agnes-video-v2.0",
    prompt: "A cinematic shot of a cat walking on the beach at sunset, soft ocean waves, warm golden lighting",
    height: 768,
    width: 1152,
    num_frames: 81,
    frame_rate: 24,
  });
  assert.ok(res.task_id || res.id, "should return a task id");
  assert.ok(res.video_id, "should return a video_id");
  assert.ok(["queued", "in_progress"].includes(String(res.status)), `unexpected status: ${res.status}`);
});

test("query video by video_id returns status", async () => {
  const created = await client.createVideo({
    model: "agnes-video-v2.0",
    prompt: "A red apple falling onto a white table in slow motion, studio lighting",
    height: 768,
    width: 1152,
    num_frames: 81,
    frame_rate: 24,
  });
  const video_id = String(created.video_id);
  await sleep(5000);
  const res = await client.queryVideo({ video_id, model_name: "agnes-video-v2.0" });
  assert.ok(["queued", "in_progress", "completed", "failed"].includes(String(res.status)));
});

test(
  "wait for a video task to complete and get the video URL",
  { timeout: 600_000 },
  async () => {
    const created = await client.createVideo({
      model: "agnes-video-v2.0",
      prompt: "Gentle ocean waves rolling on a sandy beach at golden hour, cinematic, realistic motion",
      height: 768,
      width: 1152,
      num_frames: 81,
      frame_rate: 24,
    });
    const video_id = String(created.video_id);
    const result = await client.waitForVideo(video_id, {
      model_name: "agnes-video-v2.0",
      intervalMs: 6000,
      timeoutMs: 540_000,
      onProgress: (p) => {
        // eslint-disable-next-line no-console
        console.log(`   [video progress] ${p.status} ${p.progress}%`);
      },
    });
    assert.equal(String(result.status), "completed");
    assert.ok(result.remixed_from_video_id, "completed task should have a video URL");
    assert.match(String(result.remixed_from_video_id), /^https?:\/\//);
  }
);
