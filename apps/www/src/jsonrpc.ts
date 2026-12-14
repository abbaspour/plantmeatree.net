/** The JSON-RPC envelope only (method, id, client and tool names); arguments aren't echoed. */
export async function jsonRpcSummary(req: Request) {
  const text = await req.clone().text();
  if (text.length > 64 * 1024) return { error: "body over 64 KB; not read" };
  let msg: unknown;
  try {
    msg = JSON.parse(text);
  } catch {
    return { error: "body isn't JSON" };
  }
  const one = (m: Record<string, unknown>) => {
    const params = (m.params ?? {}) as Record<string, unknown>;
    const clientInfo = (params.clientInfo ?? {}) as Record<string, unknown>;
    return {
      jsonrpc: m.jsonrpc ?? null,
      method: m.method ?? null,
      id: m.id ?? null,
      protocol_version: params.protocolVersion ?? null,
      client_name: typeof clientInfo.name === "string" ? clientInfo.name : null,
      client_version: typeof clientInfo.version === "string" ? clientInfo.version : null,
      tool: m.method === "tools/call" && typeof params.name === "string" ? params.name : null,
    };
  };
  if (Array.isArray(msg)) return { batch: msg.filter((m) => m && typeof m === "object").map((m) => one(m as Record<string, unknown>)), client_name: null };
  if (msg && typeof msg === "object") return one(msg as Record<string, unknown>);
  return { error: "body isn't a JSON-RPC message" };
}
