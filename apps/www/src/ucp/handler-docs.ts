import type { Env } from "../env.js";
import { HANDLER_ID, HANDLER_NAME, UCP_VERSION } from "./profile.js";

/** The page a UCP platform reads to learn how to pay us with this handler. UCP asks every handler to document itself. */
export function handlerSpec(env: Env): string {
  return `# ${HANDLER_NAME}

A payment handler for the **plantmeatree** test store (${env.ORIGIN}). It is for testing: payments go through Stripe's
test mode, so no real card is ever charged, and only Stripe test PaymentMethods are accepted.

## Declaration

\`\`\`json
"${HANDLER_NAME}": [{ "id": "${HANDLER_ID}", "version": "${UCP_VERSION}", "available_instruments": [{ "type": "card" }], "config": { "environment": "sandbox" } }]
\`\`\`

## Paying

Send one instrument in Complete Checkout. The credential is a Stripe test PaymentMethod id such as \`pm_card_visa\`
(see https://docs.stripe.com/testing#cards).

\`\`\`json
{ "payment": { "instruments": [ {
  "id": "pi_1", "handler_id": "${HANDLER_ID}", "type": "card",
  "credential": { "type": "stripe_payment_method", "token": "pm_card_visa" }
} ] } }
\`\`\`

The request must carry a valid HTTP message signature from your platform. Without one, or without an instrument, the
checkout moves to \`requires_escalation\` and the buyer pays on the page at \`continue_url\`.

## Errors

| Outcome | Result |
| --- | --- |
| Card refused (Stripe's message is passed on) | the checkout stays \`ready_for_complete\`; a recoverable \`payment_failed\` message |
| Card needs the buyer to confirm it (3-D Secure) | \`requires_escalation\` with \`continue_url\` |
| Unknown \`handler_id\`, more than one instrument, or a credential that is not a PaymentMethod id | a recoverable \`payment_failed\` message with a \`path\` |

Credentials are used once and never echoed back or stored.
`;
}

/** JSON Schema for the handler, hosted on the host its name starts with (UCP checks that). */
export function handlerSchema(env: Env) {
  const base = "https://ucp.dev/2026-08-25/schemas/payment_handler.json#/$defs";
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: `${env.ORIGIN}/ucp/handlers/stripe_test/schema.json`,
    name: HANDLER_NAME,
    version: UCP_VERSION,
    title: "plantmeatree Stripe test handler",
    $defs: {
      stripe_payment_method_credential: {
        type: "object",
        required: ["type", "token"],
        properties: {
          type: { const: "stripe_payment_method" },
          token: { type: "string", pattern: "^pm_[A-Za-z0-9_]+$", description: "A Stripe test PaymentMethod id." },
        },
      },
      [HANDLER_NAME]: {
        platform_schema: { allOf: [{ $ref: `${base}/platform_schema` }] },
        business_schema: { allOf: [{ $ref: `${base}/business_schema` }] },
        response_schema: { allOf: [{ $ref: `${base}/response_schema` }] },
      },
    },
  };
}
