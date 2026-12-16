import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createLlmMockServer, loadCassetteFile, saveCassetteFile } from "../src/index.js";

describe("llmmock v0.2.0 OpenAI /v1/responses & cassette replay", () => {
  it("supports /v1/responses text and function_call plus cassette save/load", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "llmmock-cas-"));
    const casPath = path.join(tmp, "cassette.json");
    saveCassetteFile(casPath, [
      { promptMatch: "deploy", toolCalls: [{ name: "run_deploy", arguments: { env: "staging" } }] },
      { promptMatch: "ping", response: "pong from cassette" },
    ]);

    const rules = loadCassetteFile(casPath);
    const srv = await createLlmMockServer({ port: 0, rules });
    try {
      const r1 = await fetch(`${srv.url}/v1/responses`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "gpt-5", input: "ping" }),
      });
      expect(r1.status).toBe(200);
      const j1 = (await r1.json()) as { output_text: string };
      expect(j1.output_text).toBe("pong from cassette");

      const r2 = await fetch(`${srv.url}/v1/responses`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "gpt-5", input: "deploy now" }),
      });
      const j2 = (await r2.json()) as { output: Array<{ type: string; name: string }> };
      expect(j2.output[0].type).toBe("function_call");
      expect(j2.output[0].name).toBe("run_deploy");
    } finally {
      await srv.close();
    }
  });
});
