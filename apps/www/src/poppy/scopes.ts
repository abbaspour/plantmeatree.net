import { SCOPES } from "@plantmeatree/shared";
import { UCP_SCOPES } from "../ucp/profile.js";

/**
 * The scopes a Personal Agent may ask for, with what each lets it do and a hint about the most consequential thing it allows
 * (§4.7). `poppy.json` publishes these, and the OpenAPI security scheme repeats them. They are the ones some operation needs, and
 * the ones signing in grants whether or not the agent asked: a person approves what the card shows, so a scope the issuer
 * grants anyway (`offline_access`, through the `poppy-refresh-token` Action) must be described here too. `orders:write` exists at
 * the issuer, and is offered so a person sees it: no operation needs it yet, because payment happens on Stripe's page.
 */
export const OFFERED_SCOPES = {
  openid: {
    description: "Sign you in to plantmeatree, as an account",
    hints: { changes: "none", personal_data: false },
  },
  profile: {
    description: "Share your name with plantmeatree",
    hints: { changes: "none", personal_data: true },
  },
  email: {
    description: "Share your email address with plantmeatree, for your account and your tax invoices",
    hints: { changes: "none", personal_data: true },
  },
  offline_access: {
    description: "Stay connected: the agent can renew its access without asking you to sign in again, until you disconnect it or the Session ends",
    hints: { changes: "none", personal_data: false },
  },
  [SCOPES.cartWrite]: {
    description: "Add trees to your cart, change them, and start a checkout. Nothing is charged until you pay on the payment page. Works without signing in too, in the Session's own cart",
    hints: { changes: "reversible", personal_data: false },
  },
  [SCOPES.ordersRead]: {
    description: "See your past orders and their status",
    hints: { changes: "none", personal_data: true },
  },
  [SCOPES.ordersWrite]: {
    description: "Place orders and pay for them. Nothing in the store uses this yet: you pay on Stripe's payment page, in your own browser",
    hints: { changes: "irreversible", personal_data: true },
  },
  [SCOPES.historyRead]: {
    description: "See the history of your activity, including what agents did for you",
    hints: { changes: "none", personal_data: true },
  },
  [UCP_SCOPES.checkoutManage]: {
    description: "Create and complete checkouts through UCP, linked to your account. Completing one with a payment instrument charges it",
    hints: { changes: "irreversible", personal_data: true },
  },
  [UCP_SCOPES.orderRead]: {
    description: "Read your orders through UCP",
    hints: { changes: "none", personal_data: true },
  },
} as const;

/** The one scope the protocol defines (§6): a signed-in browser join needs it. The website applies the agent's other scopes. */
export const BROWSER_SIGN_IN = {
  name: SCOPES.poppyBrowserSignIn,
  description: "Use the website on your behalf, with the permissions you approve",
} as const;
