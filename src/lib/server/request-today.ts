/** Today's date for the signed-in profile, for server-rendered pages. */
import { unstable_rethrow } from "next/navigation";
import { connection } from "next/server";

import { requireUser } from "./current-user";
import { getTodayDate } from "./runtime-training-data";
import { planToday } from "@/lib/week-schedule";

/**
 * Pages pass this to their components so the browser never has to guess the
 * profile's time zone. Falls back to the default zone if the lookup fails; the
 * page's own data request then reports the real problem (signed out, no plan).
 */
export async function requestToday(): Promise<string> {
  // Today depends on when the request arrives, so the page must never be
  // prerendered at build time, whatever the runtime mode.
  await connection();
  try {
    return await getTodayDate((await requireUser()).id);
  } catch (error) {
    // Next signals redirects, not-found and dynamic rendering by throwing; those must propagate.
    unstable_rethrow(error);
    return planToday(null);
  }
}
