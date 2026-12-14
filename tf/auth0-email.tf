# Auth0 sends the sign-in code and verification emails over Resend SMTP.
# The sending domain must be verified in Resend before these are delivered (see resend.tf).

resource "auth0_email_provider" "resend" {
  name                 = "smtp"
  enabled              = true
  default_from_address = "Plant Me a Tree <noreply@${var.root_domain}>"

  credentials {
    smtp_host = "smtp.resend.com"
    smtp_port = 465
    smtp_user = "resend"
    smtp_pass = var.resend_api_key
  }
}
