import { MAX_GIFT_NOTE, MAX_RECIPIENT_NAME } from "@plantmeatree/shared";
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { useTitle } from "../components/Layout.js";
import { ErrorNote, Loading, PageHeading, QuantityStepper } from "../components/ui.js";
import { formatAud } from "../lib/format.js";
import { useCart, useRemoveCartItem, useUpdateCartItem } from "../lib/queries.js";
import type { CartView } from "../lib/types.js";

type Line = CartView["items"][number];

export function CartTotals({ cart }: { cart: CartView }) {
  return (
    <dl className="space-y-2 text-base">
      <div className="flex justify-between">
        <dt className="text-muted">Trees (excluding GST)</dt>
        <dd>{formatAud(cart.subtotal_cents)}</dd>
      </div>
      <div className="flex justify-between">
        <dt className="text-muted">GST included</dt>
        <dd>{formatAud(cart.gst_cents)}</dd>
      </div>
      <div className="flex justify-between border-t border-line pt-3 text-xl font-semibold">
        <dt>Total</dt>
        <dd>{formatAud(cart.total_cents)}</dd>
      </div>
    </dl>
  );
}

function CartLine({ line }: { line: Line }) {
  const update = useUpdateCartItem();
  const remove = useRemoveCartItem();
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState(line.gift_note ?? "");
  const [recipient, setRecipient] = useState(line.recipient_name ?? "");
  const busy = update.isPending || remove.isPending;

  const saveNote = (e: FormEvent) => {
    e.preventDefault();
    update.mutate(
      { id: line.id, gift_note: note.trim() || null, recipient_name: recipient.trim() || null },
      { onSuccess: () => setEditing(false) },
    );
  };

  return (
    <li className="card flex flex-col gap-4 p-4 sm:flex-row">
      {line.image_url && <img src={line.image_url} alt="" className="aspect-[4/3] w-full rounded-lg object-cover sm:w-40" />}
      <div className="min-w-0 flex-1 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-xl font-semibold">
              <Link to={`/trees/${line.slug}`} className="hover:underline">{line.name}</Link>
            </h2>
            <p className="text-sm text-muted">{formatAud(line.unit_price_cents)} each</p>
          </div>
          <p className="text-lg font-semibold">{formatAud(line.line_total_cents)}</p>
        </div>

        {!editing ? (
          <div className="text-sm">
            {line.gift_note || line.recipient_name ? (
              <p className="rounded-lg bg-leaf-50 p-3">
                {line.recipient_name && <span className="font-semibold">For {line.recipient_name}. </span>}
                {line.gift_note && <span className="italic">“{line.gift_note}”</span>}
              </p>
            ) : (
              <p className="text-muted">No gift note.</p>
            )}
            <button type="button" className="link mt-2" onClick={() => setEditing(true)}>
              {line.gift_note || line.recipient_name ? "Edit note" : "Add a gift note"}
              <span className="sr-only"> for {line.name}</span>
            </button>
          </div>
        ) : (
          <form onSubmit={saveNote} className="space-y-3 rounded-lg bg-leaf-50 p-3">
            <div>
              <label htmlFor={`r-${line.id}`} className="label">Who is it for?</label>
              <input id={`r-${line.id}`} className="field" maxLength={MAX_RECIPIENT_NAME} value={recipient} onChange={(e) => setRecipient(e.target.value)} />
            </div>
            <div>
              <label htmlFor={`n-${line.id}`} className="label">Gift note</label>
              <textarea id={`n-${line.id}`} className="field min-h-20" maxLength={MAX_GIFT_NOTE} value={note} onChange={(e) => setNote(e.target.value)} />
              <p className="hint text-right">{note.length} / {MAX_GIFT_NOTE}</p>
            </div>
            <div className="flex gap-2">
              <button type="submit" className="btn-primary" disabled={busy}>Save note</button>
              <button type="button" className="btn-quiet" onClick={() => setEditing(false)}>Cancel</button>
            </div>
          </form>
        )}

        <div className="flex flex-wrap items-end justify-between gap-3">
          <QuantityStepper
            label={`Quantity of ${line.name}`}
            value={line.quantity}
            disabled={busy}
            onChange={(quantity) => quantity !== line.quantity && update.mutate({ id: line.id, quantity })}
          />
          <button type="button" className="btn-danger" disabled={busy} onClick={() => remove.mutate(line.id)}>
            Remove<span className="sr-only"> {line.name}</span>
          </button>
        </div>
        {(update.error || remove.error) && <ErrorNote error={update.error ?? remove.error} />}
      </div>
    </li>
  );
}

export function CartPage() {
  useTitle("Your cart");
  const { data: cart, error, isLoading, refetch } = useCart();

  if (isLoading) return <Loading label="Loading your cart" />;
  if (error || !cart) return <ErrorNote error={error} onRetry={() => void refetch()} />;

  return (
    <>
      <PageHeading title="Your cart" />
      {cart.items.length === 0 ? (
        <div className="card p-10 text-center">
          <p className="text-lg">Your cart is empty.</p>
          <Link to="/trees" className="btn-primary mt-5">Choose a tree</Link>
        </div>
      ) : (
        <div className="grid gap-8 lg:grid-cols-3">
          <ul className="space-y-4 lg:col-span-2" aria-label="Trees in your cart">
            {cart.items.map((l) => (
              <CartLine key={l.id} line={l} />
            ))}
          </ul>
          <aside className="card h-fit space-y-5 p-5 lg:sticky lg:top-24" aria-label="Order summary">
            <h2 className="text-xl font-semibold">Summary</h2>
            <CartTotals cart={cart} />
            <Link to="/checkout" className="btn-primary w-full">Check out</Link>
            <p className="text-center text-sm text-muted">You can check out without an account.</p>
          </aside>
        </div>
      )}
    </>
  );
}
