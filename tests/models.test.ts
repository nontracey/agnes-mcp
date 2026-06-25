import { test } from "node:test";
import assert from "node:assert/strict";
import { client } from "./helpers.js";
import { AGNES_MODELS } from "../src/client.js";

test("lists all Agnes models", async () => {
  const res = await client.listModels();
  const ids = (res.data ?? []).map((m) => m.id);
  const expected = [...AGNES_MODELS.chat, ...AGNES_MODELS.image, ...AGNES_MODELS.video];
  for (const id of expected) {
    assert.ok(ids.includes(id), `model ${id} should be listed; got ${ids.join(", ")}`);
  }
  assert.equal(res.object, "list");
});
