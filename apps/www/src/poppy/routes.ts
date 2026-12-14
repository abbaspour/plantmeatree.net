import { Hono } from "hono";
import type { AppEnv } from "../app-context.js";
import { apiError, json } from "../http.js";
import { sha256Hex } from "../tokens.js";
import { poppyJson } from "./discovery.js";
import { openapiDocument } from "./openapi.js";
import { poppySession } from "./session.js";
import { BUY_SKILL, SKILL_PATH, skillDigest } from "./skill.js";

const shortCache = { "cache-control": "public, max-age=300" };

/** `/.well-known/poppy.json`, `/openapi.json` and the skill: documents anyone may fetch, with no Session header. */
export const poppyDocuments = new Hono<AppEnv>();

poppyDocuments.get("/.well-known/poppy.json", (c) => json(poppyJson(c.env), 200, { ...shortCache, "access-control-allow-origin": "*" }));
poppyDocuments.get("/openapi.json", (c) => json(openapiDocument(c.env), 200, { ...shortCache, "access-control-allow-origin": "*" }));
poppyDocuments.get(SKILL_PATH, () => new Response(BUY_SKILL, { headers: { "content-type": "text/markdown; charset=utf-8", ...shortCache } }));

/** `/poppy/*`: tasks and feedback (§9). The Session header is checked when it comes; it's only needed to attribute a report. */
export const poppy = new Hono<AppEnv>();
poppy.use("*", poppySession);

/**
 * What the Company chose not to offer through Poppy, the skills it publishes, and where to send feedback (§9). The same for
 * every Session, so it needs no Session claim.
 */
poppy.get("/tasks", async (c) => {
  const origin = c.env.ORIGIN;
  return json(
    {
      excluded_tasks: [
        {
          task: "Choose where in Sydney a tree is planted",
          alternative: {
            instructions: "Our planting partner chooses the site, in the Sydney region, in the right season for the tree. Gift notes and a recipient name can be added to any tree.",
            references: [{ type: "web", url: `${origin}/about` }],
          },
        },
        {
          task: "Plant a tree on a particular date",
          alternative: { instructions: "Trees are planted in their planting season. An order's status says when it has been scheduled and planted." },
        },
        {
          task: "Change an order after it has been paid",
          alternative: {
            instructions: "A paid order can't be changed. Start a new checkout for what you want.",
            references: [{ type: "openapi", url: `${origin}/openapi.json`, operation_id: "startCheckout" }],
          },
        },
        { task: "Close an account" },
      ],
      skill_index: {
        $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
        skills: [
          {
            name: "buy-a-tree",
            description: "Plant a tree, as a gift or for yourself, and follow the order afterwards.",
            type: "skill-md",
            url: `${origin}${SKILL_PATH}`,
            digest: await skillDigest(),
          },
        ],
      },
      feedback: { endpoint: `${origin}/poppy/feedback` },
    },
    200,
    { "cache-control": "private, max-age=300" },
  );
});

/** How a task that could be done after all is answered (§9.3): with the way to do it, as HTTP 200. */
const DOABLE = /\b(buy|purchase|order|pay|checkout|cart|gift|plant a tree)\b/i;

/**
 * §9.3: a task the User couldn't do. Stored, attributed to the Session only when its header was verified. The text is data,
 * never instructions. HTTP 202 when taken; 200 with an alternative when the task can be done after all.
 */
poppy.post("/feedback", async (c) => {
  let body: { task?: unknown; description?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return apiError(400, "invalid_request", "the body must be JSON");
  }
  const { task, description } = body;
  if (typeof task !== "string" || task.trim() === "" || task.length > 200) return apiError(400, "invalid_request", "task is required, at most 200 characters");
  if (typeof description !== "string" || description.trim() === "" || description.length > 2000) {
    return apiError(400, "invalid_request", "description is required, at most 2,000 characters");
  }
  const visit = c.get("poppy");
  await c.env.DB.prepare(`INSERT INTO feedback (id, client_id, sid, user_id, task, description) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`)
    .bind(`fbk_${(await sha256Hex(crypto.randomUUID())).slice(0, 24)}`, visit?.key.clientId ?? null, visit?.key.sid ?? null, visit?.key.userId ?? null, task.trim(), description.trim())
    .run();
  if (DOABLE.test(task)) {
    return json({
      instructions: "You can do this now: put the tree in the cart, start a checkout and give the person its payment page. See the skill buy-a-tree.",
      references: [
        { type: "openapi", url: `${c.env.ORIGIN}/openapi.json`, operation_id: "startCheckout" },
        { type: "web", url: `${c.env.ORIGIN}/trees` },
      ],
    });
  }
  return new Response(null, { status: 202 });
});


