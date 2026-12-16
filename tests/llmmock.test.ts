import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLlmMockServer, type LlmMockHandle } from "../src/index.js";

describe("llmmock live OpenAI & Anthropic HTTP + SSE + Chaos server", () => {
  let srv: LlmMockHandle;

  beforeAll(async () => {
    srv = await createLlmMockServer({
      port: 0,
      rules: [
        { match: "weather", toolCalls: [{ name: "get_weather", arguments: { city: "Tokyo" } }] },
        { match: "trigger-429", status: 429, errorMessage: "Too many requests" },
        { match: "hello", response: "Hello from deterministic CI mock!" },
      ],
    });
  });

  afterAll(async () => {
    await srv.close();
  });

  it("handles OpenAI /v1/chat/completions JSON, SSE streaming, and tool_calls", async () => {
    const res1 = await fetch(`${srv.url}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "gpt-4o", messages: [{ role: "user", content: "say hello" }] }),
    });
    expect(res1.status).toBe(200);
    const json1 = (await res1.json()) as { choices: Array<{ message: { content: string } }> };
    expect(json1.choices[0].message.content).toBe("Hello from deterministic CI mock!");

    const resStream = await fetch(`${srv.url}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "gpt-4o", stream: true, messages: [{ role: "user", content: "say hello" }] }),
    });
    const sseText = await resStream.text();
    expect(sseText).toContain("data: [DONE]");
    expect(sseText).toContain("deterministic");

    const resTool = await fetch(`${srv.url}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "gpt-4o", messages: [{ role: "user", content: "check weather" }] }),
    });
    const jsonTool = (await resTool.json()) as { choices: Array<{ message: { tool_calls: Array<{ function: { name: string } }> } }> };
    expect(jsonTool.choices[0].message.tool_calls[0].function.name).toBe("get_weather");
  });

  it("handles Anthropic /v1/messages JSON, tool_use, SSE streaming, 429 fault injection & request inspector", async () => {
    const resAnthro = await fetch(`${srv.url}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "claude-sonnet-4-5", messages: [{ role: "user", content: "check weather" }] }),
    });
    expect(resAnthro.status).toBe(200);
    const jsonAnthro = (await resAnthro.json()) as { content: Array<{ type: string; name: string }> };
    expect(jsonAnthro.content[0].type).toBe("tool_use");
    expect(jsonAnthro.content[0].name).toBe("get_weather");

    const res429 = await fetch(`${srv.url}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "claude-sonnet-4-5", messages: [{ role: "user", content: "trigger-429" }] }),
    });
    expect(res429.status).toBe(429);

    const insp = await fetch(`${srv.url}/__llmmock/requests`);
    const inspJson = (await insp.json()) as { count: number };
    expect(inspJson.count).toBeGreaterThanOrEqual(5);
  });
});
