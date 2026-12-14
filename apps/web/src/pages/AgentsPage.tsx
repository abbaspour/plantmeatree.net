import { useTitle } from "../components/Layout.js";
import { PageHeading } from "../components/ui.js";

const channels = [
  {
    name: "Gemini",
    how: "Our store speaks the Universal Commerce Protocol, so a shopping assistant that supports it, such as Gemini, can build your cart and checkout with us.",
    detail: "You finish payment yourself on our secure Stripe page, in your own browser. Gemini itself can't use it until Google has connected us.",
  },
  {
    name: "Personal agents, like Muse",
    how: "An agent that speaks the Personal Agent Protocol (Poppy) finds our store at our address, shops signed out or signed in, and can even use this website in its own browser.",
    detail: "It builds the cart and starts the checkout; you pay on our Stripe page. When an agent is driving the website, a banner at the top says so.",
  },
];

export function AgentsPage() {
  useTitle("Use your AI assistant");
  const mcpUrl = `${window.location.origin}/mcp`;
  return (
    <div className="max-w-4xl">
      <PageHeading
        title="Buy a tree through your AI assistant"
        lead="People and assistants use the same store. Ask for a tree, a gift note and a quantity, and your assistant does the rest."
      />

      <section className="card mb-8 p-6" aria-labelledby="mcp-title">
        <h2 id="mcp-title" className="text-2xl font-semibold">ChatGPT and Claude</h2>
        <p className="mt-2 text-lg">
          Add our store as a connector. Your assistant then shows our trees, your cart and your orders right inside the chat, and you pay on our Stripe page.
        </p>
        <ol className="mt-4 list-decimal space-y-2 pl-6">
          <li>In your assistant's settings, find connectors and add a <strong>custom connector</strong>.</li>
          <li>
            For the address, paste <code className="rounded bg-leaf-50 px-1.5 py-0.5 font-mono text-sm">{mcpUrl}</code>
          </li>
          <li>Ask for a tree. Browsing and the cart work without signing in. Your orders and history ask you to sign in.</li>
        </ol>
        <p className="mt-3 text-sm text-muted">Uses MCP Apps. This is a test store: nothing is charged.</p>
      </section>

      <p role="note" className="mb-8 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
        <strong>Coming soon:</strong> Gemini, once Google has connected us.
      </p>

      <ul className="space-y-5">
        {channels.map((c) => (
          <li key={c.name} className="card p-6">
            <h2 className="text-2xl font-semibold">{c.name}</h2>
            <p className="mt-2 text-lg">{c.how}</p>
            <p className="mt-2 text-muted">{c.detail}</p>
          </li>
        ))}
      </ul>

      <section className="mt-12" aria-labelledby="trust-title">
        <h2 id="trust-title" className="text-2xl font-semibold">What an assistant can and can't do</h2>
        <ul className="mt-4 grid gap-4 sm:grid-cols-2">
          <li className="card p-5"><h3 className="font-sans text-lg font-semibold">You always pay</h3><p className="mt-1 text-muted">An assistant fills the cart. The payment is yours, on Stripe's page.</p></li>
          <li className="card p-5"><h3 className="font-sans text-lg font-semibold">You can see everything</h3><p className="mt-1 text-muted">Every action an assistant takes is listed under My account → History, with its name.</p></li>
          <li className="card p-5"><h3 className="font-sans text-lg font-semibold">It only does what you allow</h3><p className="mt-1 text-muted">When you connect an assistant you choose what it may do: look at orders, change the cart and so on.</p></li>
          <li className="card p-5"><h3 className="font-sans text-lg font-semibold">Guests are welcome</h3><p className="mt-1 text-muted">Not signed in? Your assistant can still build a cart, and it follows you when you sign in.</p></li>
        </ul>
      </section>
    </div>
  );
}
