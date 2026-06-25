import "dotenv/config";
import { AgnesClient } from "../src/client.js";

const key = process.env.AGNES_API_KEY;
if (!key) {
  // Tests require a real key; fail fast with a clear message.
  throw new Error("AGNES_API_KEY not set for tests (expected in .env).");
}

export const client = new AgnesClient(key, process.env.AGNES_BASE_URL);

/** Small delay to respect the free-tier RPM limit (20 RPM). */
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
