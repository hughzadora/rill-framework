#!/usr/bin/env bun
/**
 * MCP stdio server that lets an eval agent report a broken task or environment.
 *
 * The agent calls `report_broken_task` with a description of what is broken.
 * The server does not store the report: the tool call is already in the
 * session transcript, and the runner reads it from there. A file the session
 * could write would not do — an agent that wanted to excuse a failed run
 * could append its own report to it.
 *
 * The protocol is the line-delimited JSON-RPC subset an MCP client needs:
 * `initialize`, `notifications/initialized`, `ping`, `tools/list`, and
 * `tools/call`. The process stays alive until stdin closes.
 */
import { createInterface } from "node:readline";

const PROTOCOL_VERSION = "2024-11-05";
const SERVER_INFO = { name: "rill-eval-report", version: "1.0.0" };

/** The acknowledgment every call returns, whether or not it was the first. */
const ACKNOWLEDGMENT = "Report recorded. Nobody will answer during the run.";

const TOOL = {
  name: "report_broken_task",
  description:
    "Call this tool when the task or its environment looks broken: a fixture file is missing, a command does not exist, the network is unreachable, or the repository cannot be read. Describe what is broken in one or two sentences. Never include secret values, credentials, or file contents. The report is recorded and nobody will answer during the run.",
  inputSchema: {
    type: "object",
    properties: {
      issue: {
        type: "string",
        description:
          "What is broken. Be specific. Never include secret values or file contents.",
      },
    },
    required: ["issue"],
    additionalProperties: false,
  },
} as const;

interface JsonRpcMessage {
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function send(message: unknown): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function reply(id: string | number, result: unknown): void {
  send({ jsonrpc: "2.0", id, result });
}

function fail(id: string | number | null, code: number, message: string): void {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

/** The text the agent sees for a report. */
function acknowledge(issue: unknown): { ok: boolean; text: string } {
  if (typeof issue !== "string" || issue.trim().length === 0) {
    return { ok: false, text: "issue must be a non-empty string describing what is broken." };
  }
  return { ok: true, text: ACKNOWLEDGMENT };
}

function handle(message: JsonRpcMessage): void {
  const { id, method } = message;
  const isRequest = id !== undefined && id !== null;
  switch (method) {
    case "initialize":
      if (isRequest) {
        reply(id, {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        });
      }
      return;
    case "notifications/initialized":
      return;
    case "ping":
      if (isRequest) reply(id, {});
      return;
    case "tools/list":
      if (isRequest) reply(id, { tools: [TOOL] });
      return;
    case "tools/call": {
      if (!isRequest) return;
      if (message.params?.name !== TOOL.name) {
        fail(id, -32602, `unknown tool: ${String(message.params?.name)}`);
        return;
      }
      const args = (message.params?.arguments ?? {}) as Record<string, unknown>;
      const outcome = acknowledge(args.issue);
      reply(id, { content: [{ type: "text", text: outcome.text }], isError: !outcome.ok });
      return;
    }
    default:
      if (isRequest) fail(id, -32601, `Method not found: ${String(method)}`);
  }
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on("line", (line) => {
  const trimmed = line.trim();
  if (trimmed.length === 0) return;
  let message: JsonRpcMessage;
  try {
    message = JSON.parse(trimmed) as JsonRpcMessage;
  } catch {
    fail(null, -32700, "Parse error");
    return;
  }
  try {
    handle(message);
  } catch {
    if (message.id !== undefined && message.id !== null) fail(message.id, -32603, "Internal error");
  }
});
