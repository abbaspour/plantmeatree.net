/**
 * post-login: carry the anonymous session's user id into the tokens, so the API can attach the guest's
 * cart and history to the account on its first authenticated request.
 *
 * `event.anonymous_session` is only present when the login was preceded by an anonymous session
 * (Auth0 anonymous sessions, Early Access).
 */
const NAMESPACE = 'https://plantmeatree.net/';

exports.onExecutePostLogin = async (event, api) => {
  const anon = event.anonymous_session;
  if (!anon || !anon.user_id) return;
  api.idToken.setCustomClaim(`${NAMESPACE}anon_sub`, anon.user_id);
  api.accessToken.setCustomClaim(`${NAMESPACE}anon_sub`, anon.user_id);
};

exports.NAMESPACE = NAMESPACE;
