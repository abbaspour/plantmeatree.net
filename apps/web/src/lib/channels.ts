import type { Channel } from "@plantmeatree/shared";

/** How an interaction reached the store, in words a person would use. */
const LABELS: Record<Channel, string> = {
  web: "Website",
  web_agent: "Browser agent",
  mcp: "AI assistant",
  ucp: "Shopping agent",
  poppy: "Personal agent",
  poppy_browser: "Agent's browser",
};

const TONES: Record<Channel, string> = {
  web: "bg-leaf-100 text-leaf-800",
  web_agent: "bg-amber-100 text-amber-900",
  mcp: "bg-sky-100 text-sky-900",
  ucp: "bg-violet-100 text-violet-900",
  poppy: "bg-rose-100 text-rose-900",
  poppy_browser: "bg-rose-100 text-rose-900",
};

export function channelLabel(channel: string): string {
  return LABELS[channel as Channel] ?? channel;
}

export function channelTone(channel: string): string {
  return TONES[channel as Channel] ?? "bg-stone-200 text-stone-800";
}

/** "Claude" for an MCP call from Claude, or just "AI assistant" when we don't know which one. */
export function channelWho(channel: string, agentName: string | null): string {
  return agentName ? agentName : channelLabel(channel);
}
