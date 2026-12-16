import fs from "node:fs";
import path from "node:path";
import { createLlmMockServer, type MockScenarioRule } from "./server.js";

function argVal(args: string[], flag: string): string | undefined {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes("-h") || args.includes("--help")) {
    console.log(`llmmock v0.1.0 — Zero-dependency local OpenAI & Anthropic mock server for CI

Usage:
  llmmock [--port 4141] [--host 127.0.0.1] [--scenarios <rules.json>] [--latency-ms 0] [--default-response "..."]

Endpoints:
  POST /v1/chat/completions   (OpenAI JSON, SSE stream, tool_calls)
  POST /v1/messages           (Anthropic JSON, SSE stream, tool_use)
  GET  /v1/models
  GET  /__llmmock/requests    (inspect recorded requests)
  DELETE /__llmmock/requests  (clear recorded requests)`);
    return;
  }

  const portRaw = argVal(args, "--port") ?? argVal(args, "-p");
  const port = portRaw && Number.isFinite(Number(portRaw)) ? Number(portRaw) : 4141;
  const host = argVal(args, "--host") ?? "127.0.0.1";
  const latencyRaw = argVal(args, "--latency-ms");
  const defaultLatencyMs = latencyRaw && Number.isFinite(Number(latencyRaw)) ? Number(latencyRaw) : 0;
  const defaultResponse = argVal(args, "--default-response");
  const scenariosPath = argVal(args, "--scenarios") ?? argVal(args, "-s");

  let rules: MockScenarioRule[] = [];
  if (scenariosPath) {
    rules = JSON.parse(fs.readFileSync(path.resolve(scenariosPath), "utf8")) as MockScenarioRule[];
  }

  const handle = await createLlmMockServer({ port, host, defaultLatencyMs, defaultResponse, rules });
  console.log(`llmmock listening on ${handle.url}`);
  console.log(`  OpenAI base URL:    ${handle.url}/v1`);
  console.log(`  Anthropic base URL: ${handle.url}`);
  console.log(`  Inspector:          ${handle.url}/__llmmock/requests`);
}

main().catch((err) => {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 2;
});
