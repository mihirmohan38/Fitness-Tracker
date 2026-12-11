/**
 * Steps from the iPhone Shortcuts automation. Authorized by an ingest token,
 * not a session, so it does not resolve the signed-in profile like the other
 * routes: the handler in src/lib/server/daily-numbers/ingest-route.ts takes the profile
 * only from the token and can only record steps. See docs/DAILY-NUMBERS.md.
 */
import { handleStepsIngest } from "@/lib/server/daily-numbers/ingest-route";

export const runtime = "nodejs";

export function POST(request: Request): Promise<Response> {
  return handleStepsIngest(request);
}
