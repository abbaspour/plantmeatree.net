import { DomainError } from "@plantmeatree/shared";
import type { Context } from "hono";
import type { z } from "zod";
import type { Actor } from "../actions/actor.js";
import { type AppEnv, cartOwnerOf } from "../app-context.js";
import { stripeFrom } from "../checkout-flow.js";
import { StripeError, type StripeClient } from "../stripe/client.js";
import { track } from "../track.js";
import { resendMailer, type Mailer } from "../email/mailer.js";

/** Reads a JSON body and validates it. A bad body is the caller's mistake: 400, never a 500. */
export async function parseBody<S extends z.ZodType>(c: Context<AppEnv>, schema: S, opts: { optional?: boolean } = {}): Promise<z.infer<S>> {
  let raw: unknown;
  const text = await c.req.text();
  if (text === "" && opts.optional) raw = {};
  else {
    try {
      raw = JSON.parse(text);
    } catch {
      throw new DomainError("invalid_request", "the body must be JSON", 400);
    }
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
    throw new DomainError("invalid_request", `${where}${issue?.message ?? "invalid"}`, 400);
  }
  return parsed.data;
}

export function stripeFor(c: Context<AppEnv>): StripeClient {
  return stripeFrom(c.env, c.get("deps"));
}

export function mailerFor(c: Pick<Context<AppEnv>, "env" | "get">): Mailer {
  return c.get("deps").mailer ?? resendMailer(c.env.RESEND_API_KEY, c.env.EMAIL_FROM);
}

export { StripeError };

/** The person (or agent) behind a REST request, for the store actions. */
export function actorOf(c: Context<AppEnv>): Actor {
  const auth = c.get("auth");
  const poppy = c.get("poppy");
  // a signed-in person's cart is theirs; a signed-out Poppy Session, or an agent's guest browser, has the Session's cart
  const owner = auth && !auth.anonymous ? cartOwnerOf(auth) : poppy ? poppy.owner : auth ? cartOwnerOf(auth) : null;
  return {
    env: c.env,
    deps: c.get("deps"),
    owner,
    sub: auth && !auth.anonymous ? auth.sub : null,
    email: auth?.emailVerified ? (auth.email ?? undefined) : undefined,
    cls: c.get("cls"),
    track: (i) => track(c, i),
  };
}
