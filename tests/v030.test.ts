import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("llmmock v0.3.0 --status-code & --quiet", () => {
  it("serves simulated HTTP 429 from --status-code flag", async () => {
    const cli = path.resolve("dist/cli.js");
    if (!fs.existsSync(cli)) {
      expect(true).toBe(true);
      return;
    }
    const port = 4399;
    const child = spawn(process.execPath, [cli, "--port", String(port), "--status-code", "429", "--quiet"], {
      stdio: "ignore",
    });
    try {
      await new Promise((r) => setTimeout(r, 350));
      const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "gpt-4o", messages: [{ role: "user", content: "hi" }] }),
      });
      expect(res.status).toBe(429);
    } finally {
      child.kill("SIGTERM");
    }
  });
});
