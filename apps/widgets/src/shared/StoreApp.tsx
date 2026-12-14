import { useApp, useDocumentTheme, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import { type ReactNode, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Host } from "./host.js";
import "./styles.css";

interface Props<T> {
  /** shown to the host, e.g. "plantmeatree catalog" */
  name: string;
  render: (host: Host, data: T) => ReactNode;
}

/**
 * Connects the page to the chat host, waits for the tool's result, and draws it. The host decides when the page
 * is shown and re-sends a result whenever the tool is called again, so the data is always the latest.
 */
export function StoreApp<T>({ name, render }: Props<T>) {
  const [data, setData] = useState<T | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const { app, error } = useApp({
    appInfo: { name, version: "1.0.0" },
    capabilities: {},
    onAppCreated: (a) => {
      a.ontoolresult = async (result) => {
        if (result.isError) {
          const text = result.content?.find((c) => c.type === "text");
          setFailure(text && "text" in text ? text.text : "Something went wrong.");
          return;
        }
        setFailure(null);
        setData((result.structuredContent ?? null) as T | null);
      };
      a.onteardown = async () => ({});
      a.onerror = console.error;
    },
  });
  // The host's colours, fonts and light/dark setting
  useHostStyles(app, app?.getHostContext());
  useDocumentTheme();

  if (error) return <p className="pmt notice problem">Couldn't connect to the chat: {error.message}</p>;
  if (failure) return <p className="pmt notice problem">{failure}</p>;
  if (!app || !data) return <p className="pmt muted">Loading…</p>;
  return <div className="pmt">{render(app as unknown as Host, data)}</div>;
}

export function mount(node: ReactNode): void {
  const el = document.getElementById("root");
  if (el) createRoot(el).render(node);
}
