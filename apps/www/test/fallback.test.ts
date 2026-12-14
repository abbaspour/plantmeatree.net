import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/index.js";
import { harness } from "./helpers.js";

const h = harness();

/** Headers like those of a response from fetch() or the ASSETS binding in production: changing them throws. */
class ImmutableHeaders extends Headers {
  override set(): never {
    throw new TypeError("Can't modify immutable headers.");
  }
  override append(): never {
    throw new TypeError("Can't modify immutable headers.");
  }
  override delete(): never {
    throw new TypeError("Can't modify immutable headers.");
  }
}

function immutableResponse(body: string, init: ResponseInit): Response {
  const res = new Response(body, init);
  Object.defineProperty(res, "headers", { value: new ImmutableHeaders(res.headers) });
  return res;
}

/** The app with a fake website (ASSETS) that answers every path with index.html, like not_found_handling: single-page-application. */
async function withAssets(path: string) {
  const asked: string[] = [];
  const ASSETS = {
    fetch: async (req: Request) => {
      asked.push(new URL(req.url).pathname);
      return immutableResponse("<!doctype html><title>plantmeatree</title>", { status: 200, headers: { "content-type": "text/html" } });
    },
  } as unknown as Fetcher;
  const ctx = createExecutionContext();
  const res = await createApp(h.deps).fetch(new Request(`https://www.plantmeatree.test${path}`, { headers: { "x-request-id": "req-1" } }), { ...env, ASSETS }, ctx);
  await waitOnExecutionContext(ctx);
  return { res, asked };
}

describe("paths the Worker answers first but has no route for", () => {
  it("hands website paths to the assets, and still adds our request id to their read-only response", async () => {
    const { res, asked } = await withAssets("/skills/not-a-skill");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html");
    expect(res.headers.get("x-request-id")).toBe("req-1");
    expect(await res.text()).toContain("<title>plantmeatree</title>");
    expect(asked).toEqual(["/skills/not-a-skill"]);
  });

  it("answers an unknown discovery document with 404, not the website's index.html", async () => {
    for (const path of ["/.well-known/mcp.json", "/.well-known/security.txt"]) {
      const { res, asked } = await withAssets(path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get("content-type")).toContain("json");
      expect(res.headers.get("x-request-id")).toBe("req-1");
      expect(asked).toEqual([]);
    }
  });

  it("still serves the discovery documents we do have", async () => {
    for (const path of ["/.well-known/ucp", "/.well-known/poppy.json", "/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
      const { res } = await withAssets(path);
      expect(res.status, path).toBe(200);
    }
  });
});
