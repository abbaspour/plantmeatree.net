import { RESOURCE_MIME_TYPE, registerAppResource } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import type { Env } from "../env.js";
import { WIDGET_HTML } from "./widget-html.generated.js";

/**
 * The screens a chat host can draw for a tool. Each tool points at its own address, but all of them are the same page
 * (built from apps/widgets): it reads the tool's data and draws the right view. Separate addresses keep each tool's
 * screen distinct to the host, and let them diverge later without changing the tools.
 */
export const WIDGET = {
  catalog: { uri: "ui://plantmeatree/catalog.html", title: "Trees" },
  product: { uri: "ui://plantmeatree/product.html", title: "Tree" },
  cart: { uri: "ui://plantmeatree/cart.html", title: "Cart" },
  checkout: { uri: "ui://plantmeatree/checkout.html", title: "Check out" },
  orders: { uri: "ui://plantmeatree/orders.html", title: "Orders" },
} as const;

export type WidgetKey = keyof typeof WIDGET;

export function registerWidgets(server: McpServer, env: Env): void {
  for (const key of Object.keys(WIDGET) as WidgetKey[]) {
    const { uri, title } = WIDGET[key];
    registerAppResource(server, title, uri, { description: `plantmeatree: ${title}` }, async () => ({
      contents: [
        {
          uri,
          mimeType: RESOURCE_MIME_TYPE,
          text: WIDGET_HTML.store,
          _meta: {
            ui: {
              // The page can load our tree photos and nothing else. It makes its calls through the host, not the network.
              csp: { resourceDomains: [env.IMAGES_ORIGIN ?? env.ORIGIN], connectDomains: [] },
              prefersBorder: false,
            },
          },
        },
      ],
    }));
  }
}
