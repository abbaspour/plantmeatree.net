import { Link, useSearchParams } from "react-router";
import { useSession } from "../auth/session.js";
import { useTitle } from "../components/Layout.js";
import { Loading } from "../components/ui.js";

/** Why Auth0 sent someone back without signing them in, in words they can act on. */
function explain(error: string, description: string): string {
  if (/email_not_verified/.test(description)) return "We couldn't sign you in because your email address hasn't been verified. Use a sign-in method that verifies your email, such as an emailed code.";
  if (/link_failed/.test(description)) return "We couldn't connect this sign-in to your existing account. Please try again in a moment.";
  if (error === "access_denied") return description || "Sign-in was cancelled or not allowed.";
  return description || "Something went wrong while signing you in.";
}

/** The Auth0 SDK finishes the sign-in on this page by itself. This only shows progress, or what went wrong. */
export function AuthCallbackPage() {
  useTitle("Signing in");
  const session = useSession();
  const [params] = useSearchParams();
  const error = params.get("error");

  if (error) {
    return (
      <div role="alert" className="card mx-auto max-w-lg p-8 text-center">
        <h1 className="text-2xl font-semibold">We couldn't sign you in</h1>
        <p className="mt-3">{explain(error, params.get("error_description") ?? "")}</p>
        <div className="mt-6 flex justify-center gap-3">
          <button type="button" className="btn-primary" onClick={() => void session.login("/")}>Try again</button>
          <Link to="/" className="btn-secondary">Back to the home page</Link>
        </div>
      </div>
    );
  }
  return <Loading label="Signing you in" />;
}
