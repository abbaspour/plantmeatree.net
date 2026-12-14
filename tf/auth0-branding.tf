# Universal Login wears the website's look: the same cream page, white card, forest-green buttons and rounded
# corners. apps/web/src/index.css is the source of truth for the palette; keep these in step with it.
# Every text and control colour here passes WCAG AA on its background (checked: body 15:1, buttons and links
# 9.8:1, labels and placeholders 6.3:1, errors 7.6:1, input borders 4.8:1 against the 3:1 required). The website's
# fields use the same border colour (stone-500).

locals {
  brand = {
    cream     = "#faf7f0" # page background
    paper     = "#ffffff" # the sign-in card
    ink       = "#1c2a22" # text
    muted     = "#55635a" # labels, placeholders, icons
    line      = "#e3ddcf" # card outline
    leaf_50   = "#eef6ef" # read-only fields
    leaf_600  = "#2b6a3b" # focus ring, success
    leaf_700  = "#1f4d2b" # buttons, links
    leaf_800  = "#173a20" # hover
    waratah   = "#a3201a" # errors
    input_rim = "#78716c" # field outlines: 4.8:1 on white (the 3:1 minimum for form controls)
  }

  # The website serves the mark at /favicon.svg
  brand_logo = "https://${local.www_host}/favicon.svg"
}

# The new Universal Login experience (what auth0_prompt switches on in auth0-tenant.tf)
resource "auth0_branding_theme" "plantmeatree" {
  display_name = "plantmeatree"

  page_background {
    background_color = local.brand.cream
    page_layout      = "center"
  }

  widget {
    logo_url              = local.brand_logo
    logo_position         = "center"
    logo_height           = 48
    header_text_alignment = "center"
    social_buttons_layout = "bottom"
  }

  colors {
    header                    = local.brand.ink
    body_text                 = local.brand.ink
    widget_background         = local.brand.paper
    widget_border             = local.brand.line
    primary_button            = local.brand.leaf_700
    primary_button_label      = "#ffffff"
    secondary_button_border   = local.brand.leaf_700
    secondary_button_label    = local.brand.leaf_700
    links_focused_components  = local.brand.leaf_700
    base_focus_color          = local.brand.leaf_600
    base_hover_color          = local.brand.leaf_800
    icons                     = local.brand.muted
    input_background          = local.brand.paper
    input_border              = local.brand.input_rim
    input_filled_text         = local.brand.ink
    input_labels_placeholders = local.brand.muted
    read_only_background      = local.brand.leaf_50
    error                     = local.brand.waratah
    success                   = local.brand.leaf_600
    captcha_widget_theme      = "light"
  }

  borders {
    widget_corner_radius = 12
    widget_border_weight = 1
    show_widget_shadow   = true
    buttons_style        = "rounded"
    button_border_radius = 8
    button_border_weight = 1
    inputs_style         = "rounded"
    input_border_radius  = 8
    input_border_weight  = 1
  }

  # The website uses the system font stack, with a serif for headings. Universal Login can only load one web
  # font, so it keeps Auth0's default sans-serif (no font_url) rather than a different face from the site.
  fonts {
    reference_text_size = 16
    links_style         = "underlined"

    title {
      bold = true
      size = 150
    }
    subtitle {
      bold = false
      size = 87.5
    }
    body_text {
      bold = false
      size = 87.5
    }
    input_labels {
      bold = true
      size = 100
    }
    buttons_text {
      bold = true
      size = 100
    }
    links {
      bold = true
      size = 100
    }
  }
}

# Tenant-wide branding: the logo and favicon are used by pages that don't read the theme (and by emails),
# and the two colours are the fallback for classic pages.
resource "auth0_branding" "this" {
  logo_url    = local.brand_logo
  favicon_url = local.brand_logo

  colors {
    primary         = local.brand.leaf_700
    page_background = local.brand.cream
  }
}
