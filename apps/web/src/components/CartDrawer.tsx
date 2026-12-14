import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { formatAud, plural } from "../lib/format.js";
import { useCart } from "../lib/queries.js";

interface CartUi {
  /** open the slide-over cart, for example after adding a tree */
  open: () => void;
}

const CartUiContext = createContext<CartUi>({ open: () => {} });
export const useCartUi = () => useContext(CartUiContext);

/** Owns the slide-over cart. It is a native <dialog>, so focus is trapped, Escape closes it, and the page behind is inert. */
export function CartUiProvider({ children }: { children: ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  const open = useCallback(() => setOpen(true), []);
  const value = useMemo(() => ({ open }), [open]);
  return (
    <CartUiContext.Provider value={value}>
      {children}
      <CartDrawer open={isOpen} onClose={() => setOpen(false)} />
    </CartUiContext.Provider>
  );
}

function CartDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { data: cart } = useCart();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const items = cart?.items ?? [];
  const count = items.reduce((n, i) => n + i.quantity, 0);

  return (
    <dialog
      ref={ref}
      aria-labelledby="cart-drawer-title"
      onClose={onClose}
      // a click on the dimmed area (the dialog element itself, outside the panel) closes it
      onClick={(e) => e.target === ref.current && onClose()}
      className="m-0 ml-auto h-full max-h-none w-full max-w-md bg-paper p-0 shadow-2xl backdrop:bg-black/40"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 id="cart-drawer-title" className="text-xl font-semibold">
            Your cart <span className="text-base font-normal text-muted">({plural(count, "tree")})</span>
          </h2>
          <button type="button" className="btn-quiet" onClick={onClose} aria-label="Close cart">
            ✕
          </button>
        </div>

        {items.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
            <p className="text-muted">Your cart is empty.</p>
            <Link to="/trees" className="btn-primary" onClick={onClose}>
              Choose a tree
            </Link>
          </div>
        ) : (
          <>
            <ul className="flex-1 divide-y divide-line overflow-y-auto px-5">
              {items.map((i) => (
                <li key={i.id} className="flex gap-3 py-4">
                  {i.image_url && <img src={i.image_url} alt="" className="size-16 shrink-0 rounded-lg object-cover" />}
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{i.name}</p>
                    <p className="text-sm text-muted">
                      {i.quantity} × {formatAud(i.unit_price_cents)}
                    </p>
                    {i.gift_note && <p className="mt-1 truncate text-sm italic text-muted">“{i.gift_note}”</p>}
                  </div>
                  <p className="font-semibold">{formatAud(i.line_total_cents)}</p>
                </li>
              ))}
            </ul>
            <div className="space-y-3 border-t border-line p-5">
              <p className="flex justify-between text-lg font-semibold">
                <span>Total</span>
                <span>{formatAud(cart?.total_cents ?? 0)}</span>
              </p>
              <p className="text-sm text-muted">Includes {formatAud(cart?.gst_cents ?? 0)} GST.</p>
              <div className="grid grid-cols-2 gap-3">
                <Link to="/cart" className="btn-secondary" onClick={onClose}>
                  View cart
                </Link>
                <Link to="/checkout" className="btn-primary" onClick={onClose}>
                  Check out
                </Link>
              </div>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
