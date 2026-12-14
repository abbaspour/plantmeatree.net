import type { CallToolResult } from "@modelcontextprotocol/client";
import { vi } from "vitest";
import type { Host } from "../shared/host.js";

type ToolHandler = (args: Record<string, unknown>) => CallToolResult | Promise<CallToolResult>;

/** A chat host that answers tool calls from a table, and records what the page asked it to do. */
export function fakeHost(tools: Record<string, ToolHandler> = {}) {
  const calls: Array<{ name: string; arguments: Record<string, unknown> }> = [];
  const host = {
    callServerTool: vi.fn(async ({ name, arguments: args = {} }) => {
      calls.push({ name, arguments: args });
      const t = tools[name];
      if (!t) throw new Error(`unexpected tool call: ${name}`);
      return t(args);
    }),
    openLink: vi.fn(async (_p: Parameters<Host["openLink"]>[0]): Promise<{ isError?: boolean }> => ({})),
    sendMessage: vi.fn(async (_p: Parameters<Host["sendMessage"]>[0]): Promise<{ isError?: boolean }> => ({})),
    updateModelContext: vi.fn(async (_p: Parameters<Host["updateModelContext"]>[0]): Promise<unknown> => ({})),
  } satisfies Host;
  return { host, calls };
}

export const ok = (text: string, data: Record<string, unknown>): CallToolResult => ({ content: [{ type: "text", text }], structuredContent: data });
export const no = (text: string): CallToolResult => ({ isError: true, content: [{ type: "text", text }] });
