import { McpServer } from "@modelcontextprotocol/server";
import type { McpContext } from "./context.js";
import { registerTools } from "./tools.js";
import { registerWidgets } from "./widgets.js";

export const MCP_INSTRUCTIONS =
  "plantmeatree sells native Australian trees that are planted in Greater Sydney for the buyer or as a gift. " +
  "Browse with search_trees and get_tree, put trees in the cart with add_to_cart (a gift note and recipient are optional), " +
  "then start_checkout, which returns a Stripe link the person opens to pay. You never take payment yourself. " +
  "Browsing and the cart work without an account: pass the cart_token you are given back on later calls. " +
  "Orders and history need the person to sign in. Prices are in Australian dollars and include GST. Everything runs in test mode.";

/** One server per request: tools read their context (who is asking, which database) from the closure. */
export function buildMcpServer(ctx: McpContext): McpServer {
  const server = new McpServer({ name: "plantmeatree", version: "1.0.0" }, { instructions: MCP_INSTRUCTIONS });
  registerTools(server, ctx);
  registerWidgets(server, ctx.env);
  return server;
}
