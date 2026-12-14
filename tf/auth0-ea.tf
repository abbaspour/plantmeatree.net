# Settings the Auth0 provider does not have yet (Poppy personal-agent fields). scripts/auth0-ea-patch.sh sets
# them with idempotent PATCH calls. A setting the tenant refuses is reported as PENDING and does not fail the
# apply; `make -C tf auth0-ea` runs it again once Auth0 enables the feature.

resource "terraform_data" "auth0_ea" {
  triggers_replace = [
    auth0_client.web.client_id,
    auth0_resource_server.store.id,
    auth0_resource_server.mcp.id,
    local.www_host,
    filesha256("${path.module}/../scripts/auth0-ea-patch.sh"),
  ]

  provisioner "local-exec" {
    command = join(" ", [
      "${path.module}/../scripts/auth0-ea-patch.sh",
      "-f ${path.module}/secrets.auto.tfvars.json",
      "-c ${auth0_client.web.client_id}",
      "-d ${local.www_host}",
      "-r ${local.store_audience}",
      "-r ${local.mcp_audience}",
    ])
  }

  depends_on = [
    auth0_tenant.this,
    auth0_resource_server_scopes.store,
    auth0_resource_server_scopes.mcp,
  ]
}
