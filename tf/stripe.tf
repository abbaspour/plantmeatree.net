# Stripe is in TEST mode only (variables.tf refuses any other key). There are no Stripe Products:
# Checkout Sessions use inline price_data built from the D1 catalogue.

resource "stripe_webhook_endpoint" "orders" {
  url         = "https://${local.www_host}/api/stripe/webhook"
  description = "plantmeatree orders"

  enabled_events = [
    "checkout.session.completed",
    "checkout.session.expired",
    "checkout.session.async_payment_failed",
    "charge.refunded",
  ]
}
