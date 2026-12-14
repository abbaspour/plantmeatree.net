import { SCOPES } from "@plantmeatree/shared";

/**
 * Who may call each tool.
 *  - `public`   anyone: browsing needs no account. Cart tools also work for a guest (identified by a cart_token) or
 *               for a signed-in person (their account's cart).
 *  - `account`  only a signed-in person with these scopes. Calling one without a token makes the host start sign-in.
 */
export type Access = { kind: "public" } | { kind: "account"; scopes: readonly string[] };

export const TOOL_ACCESS = {
  search_trees: { kind: "public" },
  get_tree: { kind: "public" },
  view_cart: { kind: "public" },
  add_to_cart: { kind: "public" },
  update_cart_item: { kind: "public" },
  remove_cart_item: { kind: "public" },
  start_checkout: { kind: "public" },
  check_payment: { kind: "public" },
  list_orders: { kind: "account", scopes: [SCOPES.ordersRead] },
  get_order: { kind: "account", scopes: [SCOPES.ordersRead] },
  get_history: { kind: "account", scopes: [SCOPES.historyRead] },
  // Who the connection is, as the Store API's getMe: works signed out too
  get_me: { kind: "public" },
  // Troubleshooting, while ECHO_ENABLED: needs no scope at all (src/echo.ts)
  echo: { kind: "public" },
} as const satisfies Record<string, Access>;

export type ToolName = keyof typeof TOOL_ACCESS;

export const accountToolScopes = (name: string): readonly string[] | null => {
  const a = (TOOL_ACCESS as Record<string, Access>)[name];
  return a?.kind === "account" ? a.scopes : null;
};

/** Every scope the MCP server can use, for the discovery document. */
export const MCP_SCOPES = [SCOPES.cartWrite, SCOPES.ordersRead, SCOPES.ordersWrite, SCOPES.historyRead] as const;
