/** Today's date for the signed-in profile, for server-rendered pages. */
import { requireUser } from "./current-user";
import { getTodayDate } from "./runtime-training-data";
import { planToday } from "@/lib/week-schedule";

/**
 * Pages pass this to their components so the browser never has to guess the
 * profile's time zone. Falls back to the default zone if the lookup fails; the
 * page's own data request then reports the real problem (signed out, no plan).
 */
export async function requestToday(): Promise<string> {
  try {
    return await getTodayDate((await requireUser()).id);
  } catch {
    return planToday(null);
  }
}
