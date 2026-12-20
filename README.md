# @farryq/llmmock

[![npm version](https://img.shields.io/npm/v/@farryq/llmmock)](https://www.npmjs.com/package/@farryq/llmmock)
[![CI](https://github.com/farryq/llmmock/actions/workflows/ci.yml/badge.svg)](https://github.com/farryq/llmmock/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

**Zero-dependency local OpenAI & Anthropic API mock server for deterministic AI agent testing in CI — \$0 API cost, 0ms flakiness, real SSE streaming, `tool_calls`/`tool_use` simulation, HTTP 429/503 chaos fault injection & request assertion inspector.**

## Quick Start

```bash
# Start local OpenAI + Anthropic mock server in 5ms
npx @farryq/llmmock --port 4141

# Point any OpenAI or Anthropic SDK directly at it:
export OPENAI_BASE_URL=http://127.0.0.1:4141/v1
export ANTHROPIC_BASE_URL=http://127.0.0.1:4141
```

## Programmatic Vitest / Jest Usage (Zero Port Conflicts)

```ts
import { createLlmMockServer } from "@farryq/llmmock";

const mock = await createLlmMockServer({
  port: 0, // ephemeral port for parallel CI
  rules: [
    { match: "weather", toolCalls: [{ name: "get_weather", arguments: { city: "Tokyo" } }] },
    { match: "rate-limit", status: 429, errorMessage: "Rate limit exceeded" },
  ],
});

// Point your agent SDK to `${mock.url}/v1` (OpenAI) or `mock.url` (Anthropic)
// Assert every recorded turn:
expect(mock.requests()).toHaveLength(2);
await mock.close();
```

## GitHub Actions

```yaml
- uses: farryq/llmmock@v0.4.0
  with:
    port: "4141"
```

## Related AI Agent Engineering Tools

- **Debug Agent Trajectories & Tool Loops**: [`@farryq/agenttrace`](https://github.com/farryq/agenttrace)
- **Diff LLM Eval Runs in CI**: [`@farryq/evaldiff`](https://github.com/farryq/evaldiff)
- **Benchmark & Fuzz MCP Servers**: [`@farryq/mcpbench`](https://github.com/farryq/mcpbench)
- **Pack Repo Context into Exact Token Budgets**: [`@farryq/ctxpack`](https://github.com/farryq/ctxpack)
