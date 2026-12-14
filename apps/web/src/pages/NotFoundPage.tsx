import { Link } from "react-router";
import { useTitle } from "../components/Layout.js";

export function NotFoundPage() {
  useTitle("Page not found");
  return (
    <div className="card mx-auto max-w-lg p-10 text-center">
      <h1 className="text-3xl font-semibold">We couldn't find that page</h1>
      <p className="mt-3 text-muted">It may have moved, or the link may be wrong.</p>
      <Link to="/trees" className="btn-primary mt-6">See the trees</Link>
    </div>
  );
}
