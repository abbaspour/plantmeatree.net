import type { CallToolResult } from "@modelcontextprotocol/client";

/**
 * The part of the chat host's connection the pages use. The real `App` from the ext-apps SDK fits it, and a test
 * can supply a stand-in without a host.
 */
export interface Host {
  callServerTool(params: { name: string; arguments?: Record<string, unknown> }): Promise<CallToolResult>;
  openLink(params: { url: string }): Promise<{ isError?: boolean }>;
  sendMessage(params: { role: "user"; content: Array<{ type: "text"; text: string }> }): Promise<{ isError?: boolean }>;
  updateModelContext(params: { content?: Array<{ type: "text"; text: string }> }): Promise<unknown>;
}

export type ToolOutcome<T> = { ok: true; data: T; text: string } | { ok: false; message: string };

const textOf = (r: CallToolResult): string =>
  (r.content ?? [])
    .map((c) => (c.type === "text" ? c.text : ""))
    .filter(Boolean)
    .join("\n");

/** Calls one of our tools and separates "it worked, here is the data" from "it said no, here is why". */
export async function callTool<T>(host: Host, name: string, args: Record<string, unknown> = {}): Promise<ToolOutcome<T>> {
  try {
    const r = await host.callServerTool({ name, arguments: args });
    if (r.isError) return { ok: false, message: textOf(r) || "That didn't work." };
    return { ok: true, data: (r.structuredContent ?? {}) as T, text: textOf(r) };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Couldn't reach the store." };
  }
}

/**
 * When the page changes something (adds a tree, pays), the model hasn't seen it happen. Telling it keeps the chat
 * honest: it knows what is in the cart, and holds the same cart_token the page does.
 */
export async function tellModel(host: Host, text: string): Promise<void> {
  try {
    await host.updateModelContext({ content: [{ type: "text", text }] });
  } catch {
    /* the host may not support it; the page still works */
  }
}

/** Ask the assistant to do something next, as if the person had typed it. */
export async function askAssistant(host: Host, text: string): Promise<void> {
  try {
    await host.sendMessage({ role: "user", content: [{ type: "text", text }] });
  } catch {
    /* nothing to do: the person can type it */
  }
}
