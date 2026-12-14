import { getUserProfile, type UserProfile } from "@plantmeatree/core";
import type { Actor } from "./actor.js";

/** The signed-in person's profile, or null for a guest (and for someone whose account hasn't been synced yet). */
export async function myProfile(a: Actor): Promise<UserProfile | null> {
  return a.sub ? getUserProfile(a.env.DB, a.sub) : null;
}
