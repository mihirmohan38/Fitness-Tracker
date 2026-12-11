/** The signed-in profile's plan time zone, for server-rendered pages. */
import { unstable_rethrow } from "next/navigation";
import { connection } from "next/server";

import { requireUser } from "./current-user";
import { getPlanTimeZone } from "./runtime-training-data";
import { DEFAULT_TIME_ZONE } from "@/lib/week-schedule";

/**
 * Pages pass this to their components, which take today's date from the
 * browser's own clock in this zone (the browser cannot know the plan's zone).
 * Falls back to the default zone if the lookup fails; the page's own data
 * request then reports the real problem (signed out, no plan).
 */
export async function requestTimeZone(): Promise<string> {
  // The components compute today while rendering, so the page must never be
  // prerendered at build time, whatever the runtime mode.
  await connection();
  try {
    return await getPlanTimeZone((await requireUser()).id);
  } catch (error) {
    // Next signals redirects, not-found and dynamic rendering by throwing; those must propagate.
    unstable_rethrow(error);
    return DEFAULT_TIME_ZONE;
  }
}
