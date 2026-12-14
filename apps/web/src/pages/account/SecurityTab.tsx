import { UserMFAManagement, UserPasskeyManagement } from "@auth0/universal-components-react";
import { Auth0ComponentProvider } from "@auth0/universal-components-react/spa";
// scoped to the components, so it does not restyle the rest of the site; loaded only with this tab
import "@auth0/universal-components-react/styles";
import { Component, type ReactNode } from "react";

/**
 * Sign-in methods, from Auth0's Universal Components. They call the My Account API directly, which needs that
 * API activated on the tenant and this app granted access to it (see README). If it isn't, say so plainly
 * instead of breaking the whole account page.
 */
class Fallback extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="card bg-amber-50 p-6">
        <h3 className="text-lg font-semibold">Security settings aren't available yet</h3>
        <p className="mt-2 text-sm">
          Managing passkeys and other sign-in methods needs Auth0's My Account API switched on for this site. You can still sign in with an emailed code.
        </p>
      </div>
    );
  }
}

export function SecurityTab() {
  return (
    <div className="space-y-10">
      <section aria-labelledby="signin-title">
        <h2 id="signin-title" className="text-xl font-semibold">How you sign in</h2>
        <p className="mt-2 max-w-2xl text-muted">
          You sign in with a code we email you. You can add a passkey (a fingerprint, face or device PIN) or another method for extra safety.
        </p>
      </section>
      <Auth0ComponentProvider>
        <Fallback>
          <UserPasskeyManagement />
        </Fallback>
        <Fallback>
          <UserMFAManagement />
        </Fallback>
      </Auth0ComponentProvider>
    </div>
  );
}
