import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { loginUrl } from "@/lib/server/auth-redirect";
import { isHostedRuntime, NotInvitedError, requireUser, UnauthenticatedError } from "@/lib/server/current-user";
import { loadConsent, parseAuthorizationId, type ConsentView } from "@/lib/server/oauth-consent";
import { createSupabaseServerClient } from "@/lib/server/supabase-server";

import { approveAuthorization, denyAuthorization } from "./actions";
import styles from "./consent.module.css";

export const metadata: Metadata = { title: "Connect an app · Training Log" };

interface ConsentSearchParams {
  authorization_id?: string | string[];
  error?: string | string[];
}

type PageState = ConsentView | { kind: "sign_in" } | { kind: "not_invited" };

/** Signed in, invited, and the request is still pending. Redirects are returned, not thrown, so they happen outside try. */
async function pageState(authorizationId: string | null): Promise<PageState> {
  try {
    await requireUser();
  } catch (error) {
    if (error instanceof UnauthenticatedError) return { kind: "sign_in" };
    if (error instanceof NotInvitedError) return { kind: "not_invited" };
    throw error;
  }
  try {
    const supabase = await createSupabaseServerClient();
    return await loadConsent(authorizationId, supabase.auth.oauth);
  } catch (error) {
    console.error("OAuth authorization details could not be loaded", error instanceof Error ? error.name : "unknown error");
    return { kind: "invalid" };
  }
}

function Message({ label, children, alert = false }: { label: string; children: React.ReactNode; alert?: boolean }) {
  return (
    <div className={styles.message} role={alert ? "alert" : "status"}>
      <p className={styles.label}>{label}</p>
      <p>{children}</p>
    </div>
  );
}

export default async function ConsentPage({ searchParams }: { searchParams: Promise<ConsentSearchParams> }) {
  if (!isHostedRuntime()) notFound();
  const parameters = await searchParams;
  const authorizationId = parseAuthorizationId(parameters.authorization_id);
  const state = await pageState(authorizationId);

  if (state.kind === "sign_in") redirect(loginUrl({}, authorizationId ? `/oauth/consent?authorization_id=${authorizationId}` : "/oauth/consent"));
  if (state.kind === "redirect") redirect(state.url);

  if (state.kind !== "consent") {
    return (
      <main className={`app-shell ${styles.shell}`}>
        <header className="page-heading">
          <div>
            <h1>{state.kind === "not_invited" ? "Not invited." : "Request expired."}</h1>
            <p>
              {state.kind === "not_invited"
                ? "This account has not been invited to Training Log, so it cannot connect an app."
                : "This connection request is no longer valid. Start connecting again from your AI app."}
            </p>
          </div>
        </header>
      </main>
    );
  }

  const failed = parameters.error === "decision_failed";

  return (
    <main className={`app-shell ${styles.shell}`}>
      <header className="page-heading">
        <div>
          <h1>Connect an app.</h1>
          <p>{state.clientName} is asking to use your Training Log. Allow it only if you started this from your own AI app.</p>
        </div>
      </header>

      {failed && <Message label="Could not finish" alert>That did not go through. Try again, or start connecting again from your AI app.</Message>}

      <dl className={styles.facts}>
        <div className={styles.fact}><dt>App</dt><dd>{state.clientName}</dd></div>
        <div className={styles.fact}><dt>Returns to</dt><dd><strong>{state.redirectHost}</strong><span className={styles.detail}>{state.redirectUri}</span></dd></div>
        {state.email && <div className={styles.fact}><dt>Signed in as</dt><dd>{state.email}</dd></div>}
      </dl>

      <section className={styles.section} aria-labelledby="can">
        <h2 id="can" className={styles.label}>It will be able to</h2>
        <ul className={styles.list}>
          <li><strong>Read your training data.</strong> Your plan, week schedule, recorded workouts, sets, notes, weekly reviews, steps, food entries and daily targets.</li>
          <li><strong>Save training plans.</strong> A saved plan becomes your active plan. Training you have recorded is never changed.</li>
          <li><strong>Record food, steps and daily targets.</strong> Add, correct and delete food entries with calorie and macro estimates, record your step count for a day, and set your daily targets.</li>
        </ul>
      </section>

      <section className={styles.section} aria-labelledby="cannot">
        <h2 id="cannot" className={styles.label}>It will not be able to</h2>
        <p className={styles.plain}>Log or change workouts, or see anyone else&apos;s data.</p>
      </section>

      <form action={approveAuthorization} className={styles.primary}>
        <input type="hidden" name="authorization_id" value={state.authorizationId} />
        <button type="submit" className="button primary full">Allow access</button>
      </form>
      <form action={denyAuthorization} className={styles.alternate}>
        <input type="hidden" name="authorization_id" value={state.authorizationId} />
        <button type="submit" className="button secondary full">Deny</button>
      </form>
    </main>
  );
}
