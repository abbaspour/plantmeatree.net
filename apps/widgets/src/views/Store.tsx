import type { Host } from "../shared/host.js";
import type { CartData, CatalogData, CheckoutData, OrdersData, ProductData } from "../shared/types.js";
import { CartView } from "./Cart.js";
import { CatalogView } from "./Catalog.js";
import { CheckoutView } from "./Checkout.js";
import { OrdersView } from "./Orders.js";
import { ProductView } from "./Product.js";

/**
 * One page serves every screen: the host loads it for any of our tools, and the tool's data says which view to draw.
 * (Five separate pages would each carry the same 450 kB of protocol code.)
 */
export type StoreData = Partial<CatalogData & ProductData & CartData & CheckoutData & OrdersData>;

export function StoreView({ host, data }: { host: Host; data: StoreData }) {
  if (data.orders) return <OrdersView host={host} data={data as OrdersData} />;
  if (data.payment_url) return <CheckoutView host={host} data={data as CheckoutData} />;
  if (data.cart) return <CartView host={host} data={data as CartData} />;
  if (data.tree) return <ProductView host={host} data={data as ProductData} />;
  if (data.trees) return <CatalogView host={host} data={data as CatalogData} />;
  return <p className="muted">Nothing to show.</p>;
}
