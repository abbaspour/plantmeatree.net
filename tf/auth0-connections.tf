# Connection names are load-bearing: actions/link-by-verified-email.js keys on
# customers / google-oauth2 / facebook, and admin-guard keys on admins.

# Customers: Auth0-hosted users who sign in with an emailed one-time code. No passwords.
resource "auth0_connection" "customers" {
  name                 = "customers"
  display_name         = "Plant Me a Tree"
  strategy             = "auth0"
  is_domain_connection = true # third-party agents (CIMD/DCR) can only use domain-level connections

  options {
    disable_signup    = false
    requires_username = false

    # With no password there is nothing to reset
    disable_self_service_change_password = true

    attributes {
      email {
        identifier {
          active         = true
          default_method = "email_otp"
        }
        signup {
          status = "required"
          verification {
            active = true
          }
        }
        verification_method = "otp"
      }
    }

    authentication_methods {
      email_otp {
        enabled = true
      }
      password {
        enabled         = false
        signup_behavior = "block"
        api_behavior    = "optional"
      }
    }
  }
}

# Admins: separate user population, password plus MFA, no signup, admin client only.
resource "auth0_connection" "admins" {
  name     = "admins"
  strategy = "auth0"

  options {
    disable_signup         = true
    requires_username      = false
    brute_force_protection = true

    password_policy = "good"

    mfa {
      active                 = true
      return_enroll_settings = true
    }
  }
}

resource "auth0_connection" "google" {
  for_each = local.google_enabled ? toset(["google-oauth2"]) : toset([])

  name                 = each.key
  strategy             = "google-oauth2"
  is_domain_connection = true

  options {
    client_id     = var.google_client_id
    client_secret = var.google_client_secret
    scopes        = ["email", "profile"]

    # Streamlined Linking: accept Google ID tokens minted for the UCP GCP project's client
    allowed_audiences = var.google_ucp_client_id != "" ? [var.google_ucp_client_id] : []
  }
}

# A fresh tenant ships with a google-oauth2 connection on Auth0's dev keys. Names are unique, so
# adopt it rather than fight it. Set import_existing_google_connection to its con_... id.
import {
  for_each = var.import_existing_google_connection != "" ? toset(["google-oauth2"]) : toset([])
  to       = auth0_connection.google["google-oauth2"]
  id       = var.import_existing_google_connection
}

resource "auth0_connection" "facebook" {
  for_each = local.facebook_enabled ? toset(["facebook"]) : toset([])

  name                 = each.key
  strategy             = "facebook"
  is_domain_connection = true

  options {
    client_id     = var.facebook_client_id
    client_secret = var.facebook_client_secret
    scopes        = ["email", "public_profile"]
  }
}

# enable_client_connections is false (auth0-tenant.tf), so these lists are the whole truth about who can
# sign in where. A client missing from a list cannot use that connection.
locals {
  customer_clients = [auth0_client.web.client_id, auth0_client.jwt_io.client_id]
}

resource "auth0_connection_clients" "customers" {
  connection_id   = auth0_connection.customers.id
  enabled_clients = local.customer_clients
}

resource "auth0_connection_clients" "admins" {
  connection_id   = auth0_connection.admins.id
  enabled_clients = [auth0_client.admin.client_id]
}

resource "auth0_connection_clients" "google" {
  for_each = auth0_connection.google

  connection_id   = each.value.id
  enabled_clients = local.customer_clients
}

resource "auth0_connection_clients" "facebook" {
  for_each = auth0_connection.facebook

  connection_id   = each.value.id
  enabled_clients = local.customer_clients
}
