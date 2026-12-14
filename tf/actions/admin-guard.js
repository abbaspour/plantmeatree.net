/**
 * post-login: keep the two user populations apart.
 * - The admin client only accepts the `admins` connection.
 * - The `admins` connection only signs in to the admin client.
 *
 * Secret: ADMIN_CLIENT_ID.
 */
exports.onExecutePostLogin = async (event, api) => {
  const isAdminClient = event.client.client_id === event.secrets.ADMIN_CLIENT_ID;
  // A token exchange (the MCP server acting for a customer) may carry no connection
  const isAdminConnection = Boolean(event.connection) && event.connection.name === 'admins';
  if (isAdminClient !== isAdminConnection) {
    api.access.deny('wrong_audience', 'This account cannot sign in here.');
  }
};
