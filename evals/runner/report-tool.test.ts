import { describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { join } from "node:path";

const TOOL = join(import.meta.dir, "report-tool.ts");

interface RpcResponse {
  id?: string | number | null;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

/** Drive the server over one stdio connection and collect its replies. */
async function exchange(
  messages: unknown[],
): Promise<{ code: number | null; responses: RpcResponse[]; stderr: string }> {
  const child = spawn("bun", ["run", TOOL], { stdio: ["pipe", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  for (const message of messages) child.stdin.write(`${JSON.stringify(message)}\n`);
  child.stdin.end();
  const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
  const responses = stdout
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as RpcResponse);
  return { code, responses, stderr };
}

describe("report tool MCP handshake", () => {
  test("answers initialize and tools/list and ignores the initialized notification", async () => {
    const { responses } = await exchange([
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test" } },
      },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
    ]);
    expect(responses).toHaveLength(2);
    expect(responses[0].id).toBe(1);
    expect(responses[0].result?.protocolVersion).toBe("2024-11-05");
    expect(responses[0].result?.serverInfo).toEqual({ name: "rill-eval-report", version: "1.0.0" });
    expect(responses[1].id).toBe(2);
    const tools = responses[1].result?.tools as Array<{ name: string; inputSchema: unknown }>;
    expect(tools[0].name).toBe("report_broken_task");
  });

  test("an unknown method returns a method-not-found error", async () => {
    const { responses } = await exchange([{ jsonrpc: "2.0", id: 9, method: "tools/nope" }]);
    expect(responses[0].id).toBe(9);
    expect(responses[0].error?.code).toBe(-32601);
  });
});

describe("report tool records broken tasks", () => {
  test("returns the fixed acknowledgment and writes nothing the agent could forge", async () => {
    const { responses } = await exchange([
      { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "report_broken_task", arguments: { issue: "the fixture file is missing" } },
      },
    ]);
    const call = responses.find((response) => response.id === 2);
    expect(call?.result?.isError).toBe(false);
    const content = call?.result?.content as Array<{ text: string }>;
    expect(content[0].text).toBe("Report recorded. Nobody will answer during the run.");
  });

  test("an empty issue is rejected", async () => {
    const { responses } = await exchange([
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "report_broken_task", arguments: { issue: "   " } },
      },
    ]);
    expect(responses[0].result?.isError).toBe(true);
  });

  test("every call returns the same acknowledgment", async () => {
    const call = (id: number) => ({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name: "report_broken_task", arguments: { issue: "same problem" } },
    });
    const { responses } = await exchange([call(1), call(2)]);
    const texts = responses.map((response) => {
      const content = response.result?.content as Array<{ text: string }>;
      return content[0].text;
    });
    expect(texts[0]).toBe(texts[1]);
  });
});
