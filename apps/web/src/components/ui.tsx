import type { OrderStatus } from "@plantmeatree/shared";
import { type ReactNode, useId } from "react";
import { isApiError } from "../lib/api.js";

export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-3 py-16 text-muted">
      <span aria-hidden className="size-5 animate-spin rounded-full border-2 border-leaf-600 border-t-transparent" />
      <span>{label}…</span>
    </div>
  );
}

/** Shows what went wrong in words a person can act on, with a way to retry. */
export function ErrorNote({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = isApiError(error) ? error.message : "Something went wrong. Please try again.";
  return (
    <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-red-900">
      <p>{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn-secondary mt-3">
          Try again
        </button>
      )}
    </div>
  );
}

export function PageHeading({ title, lead, children }: { title: string; lead?: string; children?: ReactNode }) {
  return (
    <header className="mb-8">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
      {lead && <p className="mt-3 max-w-2xl text-lg text-muted">{lead}</p>}
      {children}
    </header>
  );
}

/** − 3 + : a number field people can also type into. */
export function QuantityStepper({
  value,
  onChange,
  min = 1,
  max = 100,
  label = "Quantity",
  disabled,
}: {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  label?: string;
  disabled?: boolean;
}) {
  const id = useId();
  const clamp = (n: number) => Math.min(max, Math.max(min, Number.isFinite(n) ? Math.trunc(n) : min));
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <div className="inline-flex items-stretch overflow-hidden rounded-lg border border-stone-500 bg-paper">
        <button
          type="button"
          aria-label={`Fewer: ${label}`}
          className="min-h-11 w-11 text-xl hover:bg-leaf-50 disabled:opacity-40"
          disabled={disabled || value <= min}
          onClick={() => onChange(clamp(value - 1))}
        >
          −
        </button>
        <input
          id={id}
          inputMode="numeric"
          className="w-14 border-x border-stone-300 text-center text-base"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(clamp(Number(e.target.value.replace(/\D/g, ""))))}
        />
        <button
          type="button"
          aria-label={`More: ${label}`}
          className="min-h-11 w-11 text-xl hover:bg-leaf-50 disabled:opacity-40"
          disabled={disabled || value >= max}
          onClick={() => onChange(clamp(value + 1))}
        >
          +
        </button>
      </div>
    </div>
  );
}

const STATUS: Record<OrderStatus, { label: string; tone: string }> = {
  pending_payment: { label: "Awaiting payment", tone: "bg-amber-100 text-amber-900" },
  paid: { label: "Paid", tone: "bg-leaf-100 text-leaf-800" },
  scheduled: { label: "Planting scheduled", tone: "bg-sky-100 text-sky-900" },
  planted: { label: "Planted", tone: "bg-leaf-700 text-white" },
  cancelled: { label: "Cancelled", tone: "bg-stone-200 text-stone-800" },
  refunded: { label: "Refunded", tone: "bg-stone-200 text-stone-800" },
};

export function StatusBadge({ status }: { status: OrderStatus }) {
  const s = STATUS[status] ?? { label: status, tone: "bg-stone-200 text-stone-800" };
  return <span className={`badge ${s.tone}`}>{s.label}</span>;
}

/** Where an order is on its way to being planted. */
export function OrderProgress({ status }: { status: OrderStatus }) {
  const steps: Array<{ key: OrderStatus; label: string }> = [
    { key: "paid", label: "Paid" },
    { key: "scheduled", label: "Planting scheduled" },
    { key: "planted", label: "Planted" },
  ];
  if (status === "cancelled" || status === "refunded" || status === "pending_payment") return null;
  const at = steps.findIndex((s) => s.key === status);
  return (
    <ol className="flex flex-wrap gap-x-6 gap-y-2" aria-label="Order progress">
      {steps.map((s, i) => (
        <li key={s.key} aria-current={i === at ? "step" : undefined} className={i <= at ? "font-semibold text-leaf-700" : "text-muted"}>
          <span aria-hidden>{i <= at ? "● " : "○ "}</span>
          {s.label}
        </li>
      ))}
    </ol>
  );
}
