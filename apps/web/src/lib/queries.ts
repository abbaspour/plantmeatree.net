import type { AddCartItem, UpdateCartItem } from "@plantmeatree/shared";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, hasSession } from "./api.js";
import {
  type AccountUser,
  type CartView,
  type CheckoutStart,
  type CheckoutStatus,
  EMPTY_CART,
  type InteractionRow,
  type Order,
  type Page,
  type Product,
} from "./types.js";

export const keys = {
  products: ["products"] as const,
  product: (slug: string) => ["product", slug] as const,
  cart: ["cart"] as const,
  orders: ["orders"] as const,
  order: (id: string, token?: string) => ["order", id, token ?? null] as const,
  history: (filters: HistoryFilters) => ["history", filters] as const,
  me: ["me"] as const,
  checkout: (id: string) => ["checkout", id] as const,
};

// ---- Catalogue (public) -----------------------------------------------------------------------------------------

export function useProducts() {
  return useQuery({
    queryKey: keys.products,
    queryFn: async () => (await api<{ products: Product[] }>("/api/products", { auth: "optional" })).products,
    staleTime: 5 * 60_000,
  });
}

export function useProduct(slug: string | undefined) {
  return useQuery({
    queryKey: keys.product(slug ?? ""),
    enabled: Boolean(slug),
    queryFn: async () => (await api<{ product: Product }>(`/api/products/${encodeURIComponent(slug ?? "")}`, { auth: "optional" })).product,
    staleTime: 5 * 60_000,
  });
}

// ---- Cart ---------------------------------------------------------------------------------------------------------

export function useCart() {
  return useQuery({
    queryKey: keys.cart,
    queryFn: async (): Promise<CartView> => {
      // Someone with no session has no cart. Don't start a guest session just to find that out.
      if (!(await hasSession())) return EMPTY_CART;
      return (await api<{ cart: CartView }>("/api/cart")).cart;
    },
  });
}

function useCartMutation<V>(run: (v: V) => Promise<{ cart: CartView }>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: ({ cart }) => qc.setQueryData(keys.cart, cart),
  });
}

export function useAddToCart() {
  return useCartMutation((item: AddCartItem) => api("/api/cart/items", { method: "POST", body: item }));
}

export function useUpdateCartItem() {
  return useCartMutation(({ id, ...patch }: { id: string } & UpdateCartItem) =>
    api(`/api/cart/items/${encodeURIComponent(id)}`, { method: "PATCH", body: patch }),
  );
}

export function useRemoveCartItem() {
  return useCartMutation((id: string) => api(`/api/cart/items/${encodeURIComponent(id)}`, { method: "DELETE" }));
}

// ---- Checkout -----------------------------------------------------------------------------------------------------

export function useStartCheckout() {
  return useMutation({
    mutationFn: (buyer: { name?: string; email?: string }) =>
      api<CheckoutStart>("/api/checkout", { method: "POST", body: { buyer } }),
  });
}

/** Polls until Stripe's webhook has made the order. Stops by itself once it exists. */
export function useCheckoutStatus(id: string | undefined) {
  return useQuery({
    queryKey: keys.checkout(id ?? ""),
    enabled: Boolean(id),
    queryFn: () => api<CheckoutStatus>(`/api/checkout/${encodeURIComponent(id ?? "")}`),
    refetchInterval: (q) => (q.state.data?.order || q.state.status === "error" ? false : 2000),
    retry: false,
  });
}

// ---- Account --------------------------------------------------------------------------------------------------------

export function useMe(enabled = true) {
  return useQuery({
    queryKey: keys.me,
    enabled,
    queryFn: async () => (await api<{ user: AccountUser | null }>("/api/me", { auth: "user" })).user,
  });
}

export function useOrders(enabled = true) {
  return useQuery({
    queryKey: keys.orders,
    enabled,
    queryFn: async () => (await api<{ orders: Order[] }>("/api/orders", { auth: "user" })).orders,
  });
}

/** One order. A guest opens it with the signed `t` from their email; an account owner needs no token in the URL. */
export function useOrder(id: string | undefined, token?: string) {
  return useQuery({
    queryKey: keys.order(id ?? "", token),
    enabled: Boolean(id),
    retry: false,
    queryFn: async () => {
      const path = `/api/orders/${encodeURIComponent(id ?? "")}${token ? `?t=${encodeURIComponent(token)}` : ""}`;
      return (await api<{ order: Order }>(path, { auth: token ? "none" : "user" })).order;
    },
  });
}

export interface HistoryFilters {
  channel?: string;
  action?: string;
}

export function useHistory(filters: HistoryFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: keys.history(filters),
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      const q = new URLSearchParams({ limit: "25" });
      if (filters.channel) q.set("channel", filters.channel);
      if (filters.action) q.set("action", filters.action);
      if (pageParam) q.set("cursor", pageParam);
      return api<Page<InteractionRow>>(`/api/me/history?${q}`, { auth: "user" });
    },
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });
}
