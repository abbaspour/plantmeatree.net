import type { ReactNode } from "react";

export const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Descriptions use paragraphs and **bold**. Built as elements, never HTML, so nothing in the text can inject markup. */
export function Prose({ text }: { text: string }) {
  const paras = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const inline = (s: string): ReactNode[] =>
    s.split(/(\*\*[^*]+\*\*)/g).map((part, i) => (part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : part));
  return (
    <div className="stack">
      {paras.map((p, i) => (
        <p key={i} style={{ margin: 0 }}>
          {inline(p.replace(/\n/g, " "))}
        </p>
      ))}
    </div>
  );
}
