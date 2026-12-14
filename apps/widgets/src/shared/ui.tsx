import type { ReactNode } from "react";

/** − 3 + */
export function Stepper({ value, onChange, min = 1, max = 100, label, disabled }: { value: number; onChange: (n: number) => void; min?: number; max?: number; label: string; disabled?: boolean }) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" aria-label={`Fewer ${label}`} disabled={disabled || value <= min} onClick={() => onChange(value - 1)}>
        −
      </button>
      <span aria-live="polite">{value}</span>
      <button type="button" aria-label={`More ${label}`} disabled={disabled || value >= max} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}

export function Notice({ children, problem }: { children: ReactNode; problem?: boolean }) {
  return (
    <p className={`notice${problem ? " problem" : ""}`} role={problem ? "alert" : "status"}>
      {children}
    </p>
  );
}
