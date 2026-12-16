import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";

export interface CassetteEntry {
  promptMatch: string;
  model?: string;
  response?: string;
  toolCalls?: MockToolCall[];
}

export function loadCassetteFile(filePath: string): MockScenarioRule[] {
  const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as { entries?: CassetteEntry[] } | CassetteEntry[];
  const list = Array.isArray(raw) ? raw : raw.entries ?? [];
  return list.map((e) => ({
    match: e.promptMatch,
    model: e.model,
    response: e.response,
    toolCalls: e.toolCalls,
  }));
}

export function saveCassetteFile(filePath: string, entries: CassetteEntry[]): void {
  fs.writeFileSync(filePath, JSON.stringify({ version: 1, entries }, null, 2) + "\n", "utf8");
}

export interface MockToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface MockScenarioRule {
  match?: string;
  model?: string;
  turn?: number;
  status?: number;
  errorMessage?: string;
  response?: string;
  toolCalls?: MockToolCall[];
  latencyMs?: number;
}

export interface RecordedRequest {
  index: number;
  timestamp: string;
  method: string;
  path: string;
  model: string;
  stream: boolean;
  promptText: string;
  body: Record<string, unknown>;
}

export interface LlmMockOptions {
  port?: number;
  host?: string;
  defaultResponse?: string;
  defaultLatencyMs?: number;
  rules?: MockScenarioRule[];
}

export interface LlmMockHandle {
  url: string;
  port: number;
  requests: () => RecordedRequest[];
  reset: () => void;
  addRule: (rule: MockScenarioRule) => void;
  close: () => Promise<void>;
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}

function extractPromptText(body: Record<string, unknown>): string {
  if (typeof body.input === "string") return body.input;
  if (Array.isArray(body.input)) {
    return (body.input as Array<Record<string, unknown>>)
      .map((item) => (typeof item.content === "string" ? item.content : typeof item.text === "string" ? item.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  const messages = body.messages;
  if (!Array.isArray(messages)) return "";
  const texts: string[] = [];
  for (const m of messages as Array<Record<string, unknown>>) {
    if (typeof m.content === "string") {
      texts.push(m.content);
    } else if (Array.isArray(m.content)) {
      for (const b of m.content as Array<Record<string, unknown>>) {
        if (typeof b.text === "string") texts.push(b.text);
      }
    }
  }
  return texts.join("\n");
}

function matchRule(rules: MockScenarioRule[], prompt: string, model: string, turn: number): MockScenarioRule | undefined {
  for (const r of rules) {
    if (r.turn !== undefined && r.turn !== turn) continue;
    if (r.model && !model.toLowerCase().includes(r.model.toLowerCase())) continue;
    if (r.match) {
      if (r.match.startsWith("/") && r.match.endsWith("/") && r.match.length > 2) {
        const re = new RegExp(r.match.slice(1, -1), "i");
        if (!re.test(prompt)) continue;
      } else if (!prompt.toLowerCase().includes(r.match.toLowerCase())) {
        continue;
      }
    }
    return r;
  }
  return undefined;
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch {
        resolve({});
      }
    });
  });
}

function estimateTokens(s: string): number {
  return Math.max(1, Math.ceil(s.length / 4));
}

export async function createLlmMockServer(options: LlmMockOptions = {}): Promise<LlmMockHandle> {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 0;
  const defaultResponse = options.defaultResponse ?? "Mocked LLM response from @farryq/llmmock.";
  const defaultLatencyMs = options.defaultLatencyMs ?? 0;
  const rules: MockScenarioRule[] = [...(options.rules ?? [])];
  const recorded: RecordedRequest[] = [];

  const server = http.createServer(async (req, res) => {
    const reqPath = (req.url ?? "/").split("?")[0];
    const method = req.method ?? "GET";

    if (reqPath === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok", requests: recorded.length }));
      return;
    }

    if (reqPath === "/__llmmock/requests") {
      if (method === "DELETE") {
        recorded.length = 0;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ cleared: true }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ count: recorded.length, requests: recorded }, null, 2));
      return;
    }

    if (reqPath === "/v1/models" && method === "GET") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          object: "list",
          data: [
            { id: "gpt-4o", object: "model", owned_by: "llmmock" },
            { id: "claude-sonnet-4-5", object: "model", owned_by: "llmmock" },
            { id: "deepseek-r1", object: "model", owned_by: "llmmock" },
          ],
        })
      );
      return;
    }

    if (method === "POST" && (reqPath === "/v1/chat/completions" || reqPath === "/v1/messages" || reqPath === "/v1/responses")) {
      const body = await readJsonBody(req);
      const model = typeof body.model === "string" ? body.model : reqPath === "/v1/messages" ? "claude-sonnet-4-5" : "gpt-4o";
      const stream = Boolean(body.stream);
      const promptText = extractPromptText(body);
      const turn = recorded.length + 1;

      recorded.push({
        index: turn,
        timestamp: new Date().toISOString(),
        method,
        path: reqPath,
        model,
        stream,
        promptText,
        body,
      });

      const rule = matchRule(rules, promptText, model, turn);
      const latency = rule?.latencyMs ?? defaultLatencyMs;
      await sleep(latency);

      if (rule?.status && rule.status >= 400) {
        const errMsg = rule.errorMessage ?? (rule.status === 429 ? "Rate limit exceeded (simulated by llmmock)" : "Simulated upstream error");
        res.writeHead(rule.status, { "content-type": "application/json", ...(rule.status === 429 ? { "retry-after": "1" } : {}) });
        res.end(JSON.stringify({ error: { type: "mock_error", message: errMsg, code: rule.status } }));
        return;
      }

      const text = rule?.response ?? defaultResponse;
      const toolCalls = rule?.toolCalls;
      const promptTokens = estimateTokens(promptText);
      const completionTokens = estimateTokens(text);
      const id = `mock_${turn}_${Date.now()}`;

      if (reqPath === "/v1/responses") {
        const outputItems =
          toolCalls && toolCalls.length > 0
            ? toolCalls.map((tc, i) => ({
                type: "function_call",
                id: `fc_${turn}_${i + 1}`,
                call_id: `call_${turn}_${i + 1}`,
                name: tc.name,
                arguments: JSON.stringify(tc.arguments),
              }))
            : [
                {
                  type: "message",
                  id: `msg_${turn}`,
                  role: "assistant",
                  content: [{ type: "output_text", text }],
                },
              ];
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: `resp_${turn}_${Date.now()}`,
            object: "response",
            model,
            status: "completed",
            output: outputItems,
            output_text: toolCalls?.length ? "" : text,
            usage: { input_tokens: promptTokens, output_tokens: completionTokens, total_tokens: promptTokens + completionTokens },
          })
        );
        return;
      }

      if (reqPath === "/v1/chat/completions") {
        if (stream) {
          res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
          const words = text.split(/(\s+)/).filter(Boolean);
          for (const chunk of words) {
            const evt = {
              id,
              object: "chat.completion.chunk",
              created: Math.floor(Date.now() / 1000),
              model,
              choices: [{ index: 0, delta: { role: "assistant", content: chunk }, finish_reason: null }],
            };
            res.write(`data: ${JSON.stringify(evt)}\n\n`);
          }
          const endEvt = {
            id,
            object: "chat.completion.chunk",
            created: Math.floor(Date.now() / 1000),
            model,
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          };
          res.write(`data: ${JSON.stringify(endEvt)}\n\n`);
          res.write("data: [DONE]\n\n");
          res.end();
          return;
        }

        const message: Record<string, unknown> = toolCalls && toolCalls.length > 0
          ? {
              role: "assistant",
              content: null,
              tool_calls: toolCalls.map((tc, i) => ({
                id: `call_${turn}_${i + 1}`,
                type: "function",
                function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
              })),
            }
          : { role: "assistant", content: text };

        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id,
            object: "chat.completion",
            created: Math.floor(Date.now() / 1000),
            model,
            choices: [{ index: 0, message, finish_reason: toolCalls?.length ? "tool_calls" : "stop" }],
            usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens },
          })
        );
        return;
      }

      // Anthropic /v1/messages
      if (stream) {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        res.write(`event: message_start\ndata: ${JSON.stringify({ type: "message_start", message: { id, type: "message", role: "assistant", model, content: [] } })}\n\n`);
        for (const chunk of text.split(/(\s+)/).filter(Boolean)) {
          res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: chunk } })}\n\n`);
        }
        res.write(`event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`);
        res.end();
        return;
      }

      const contentBlocks =
        toolCalls && toolCalls.length > 0
          ? toolCalls.map((tc, i) => ({ type: "tool_use", id: `toolu_${turn}_${i + 1}`, name: tc.name, input: tc.arguments }))
          : [{ type: "text", text }];

      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          id,
          type: "message",
          role: "assistant",
          model,
          content: contentBlocks,
          stop_reason: toolCalls?.length ? "tool_use" : "end_turn",
          usage: { input_tokens: promptTokens, output_tokens: completionTokens },
        })
      );
      return;
    }

    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: `Unknown endpoint: ${method} ${reqPath}` }));
  });

  await new Promise<void>((resolve) => server.listen(port, host, () => resolve()));
  const addr = server.address() as AddressInfo;

  return {
    url: `http://${host}:${addr.port}`,
    port: addr.port,
    requests: () => [...recorded],
    reset: () => {
      recorded.length = 0;
    },
    addRule: (rule: MockScenarioRule) => {
      rules.unshift(rule);
    },
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}
