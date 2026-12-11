import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { safeNextPath } from "@/lib/server/auth-redirect";
import { isHostedRuntime } from "@/lib/server/current-user";

import { sendMagicLink, signInWithGoogle } from "./actions";
import styles from "./login.module.css";

export const metadata: Metadata = { title: "Sign in · Training Log" };

const errorMessages: Record<string, string> = {
  invalid_email: "Enter a valid email address.",
  google_failed: "Google sign-in could not be started. Try again.",
  link_invalid: "That sign-in link has expired or was already used. Request a new one.",
  misconfigured: "Sign-in is not available right now. Tell the owner that sign-in needs to be configured.",
  not_invited: "This account has not been invited. Ask the owner to invite this email address.",
};

interface LoginSearchParams {
  sent?: string;
  error?: string;
  next?: string;
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<LoginSearchParams> }) {
  if (!isHostedRuntime()) redirect("/");
  const parameters = await searchParams;
  const next = safeNextPath(parameters.next);
  const error = parameters.error ? errorMessages[parameters.error] ?? "Sign-in failed. Try again." : null;
  const sent = parameters.sent === "1";

  return (
    <main className={`app-shell ${styles.shell}`}>
      <header className="page-heading">
        <div>
          <h1>Sign in.</h1>
          <p>Training Log is private. Use the email address you were invited with.</p>
        </div>
      </header>

      {error && (
        <div className={styles.message} role="alert">
          <p className={styles.messageLabel}>Could not sign in</p>
          <p>{error}</p>
        </div>
      )}
      {sent && (
        <div className={styles.message} role="status">
          <p className={styles.messageLabel}>Check your email</p>
          <p>If that address has been invited, a sign-in link is on its way. Open it on this device. If nothing arrives in a few minutes, try again later.</p>
        </div>
      )}

      <form action={sendMagicLink} className={styles.form}>
        <input type="hidden" name="next" value={next} />
        <label className="label" htmlFor="email">Email</label>
        <input id="email" name="email" type="email" autoComplete="email" inputMode="email" required maxLength={254} className={styles.input} />
        <button type="submit" className="button primary full">Email me a sign-in link</button>
      </form>

      <form action={signInWithGoogle} className={styles.alternate}>
        <input type="hidden" name="next" value={next} />
        <button type="submit" className="button secondary full">Continue with Google</button>
      </form>
    </main>
  );
}
