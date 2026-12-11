/** Resolves the profile a request acts for. The only way a route obtains a user id. */
import { FIRST_PROFILE_ID, findProfileByAuthUser, type Profile } from "./profiles";
import { MISCONFIGURED_MESSAGE, runtimeMode, type RuntimeMode } from "./runtime-mode";
import { verifiedSession } from "./supabase-server";

export class UnauthenticatedError extends Error {
  readonly code = "UNAUTHENTICATED";

  constructor() {
    super("Sign in to continue.");
    this.name = "UnauthenticatedError";
  }
}

export class NotInvitedError extends Error {
  readonly code = "NOT_INVITED";

  constructor() {
    super("This account has not been invited.");
    this.name = "NotInvitedError";
  }
}

const LOCAL_PROFILE: Profile = { id: FIRST_PROFILE_ID, email: "local@localhost", displayName: "Local" };

/** True when sign-in applies. A misconfigured deployment counts as hosted so nothing is served without a session. */
export function isHostedRuntime(): boolean {
  return runtimeMode() !== "local";
}

export interface RequireUserDependencies {
  mode: () => RuntimeMode;
  session: () => Promise<{ authUserId: string; email: string | null } | null>;
  findProfile: (authUserId: string) => Promise<Profile | null>;
}

const defaults: RequireUserDependencies = {
  mode: runtimeMode,
  session: verifiedSession,
  findProfile: (authUserId) => findProfileByAuthUser(authUserId),
};

export async function requireUser(dependencies: RequireUserDependencies = defaults): Promise<Profile> {
  const mode = dependencies.mode();
  if (mode === "local") return LOCAL_PROFILE;
  if (mode === "misconfigured") throw new Error(MISCONFIGURED_MESSAGE);
  const session = await dependencies.session();
  if (!session) throw new UnauthenticatedError();
  const profile = await dependencies.findProfile(session.authUserId);
  if (!profile) throw new NotInvitedError();
  return profile;
}
