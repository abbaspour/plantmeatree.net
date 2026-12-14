/**
 * post-login: put the signed-in user's email and name into the access token, under our namespace.
 *
 * The Store API creates its own user record from these claims on the first authenticated request, so it
 * never has to call Auth0 to learn who someone is. They are only set for a real user: an anonymous
 * session has no profile, and the `link-by-verified-email` Action has already denied any login whose
 * email is not verified. Run it after `link-by-verified-email`, so the profile is the primary user's.
 */
const NAMESPACE = 'https://plantmeatree.net/';

exports.onExecutePostLogin = async (event, api) => {
  const user = event.user;
  if (!user || !user.email) return;
  api.accessToken.setCustomClaim(`${NAMESPACE}email`, user.email);
  api.accessToken.setCustomClaim(`${NAMESPACE}email_verified`, user.email_verified === true);
  if (user.name) api.accessToken.setCustomClaim(`${NAMESPACE}name`, user.name);
};
