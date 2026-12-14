import { json } from "../http.js";

/** A UCP protocol error: an HTTP status with `{code, content}`, which is how UCP's REST binding reports these. */
export class UcpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = "UcpError";
  }
}

export function ucpErrorResponse(e: UcpError, continueUrl?: string): Response {
  return json({ code: e.code, content: e.message, ...(continueUrl ? { continue_url: continueUrl } : {}) }, e.status, { "cache-control": "no-store", ...e.headers });
}
