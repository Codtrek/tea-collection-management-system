import type { Href } from "expo-router";

import type { MobileLoginResult } from "@/app/services/api/auth.api";

/** Who is signed in, for screens that show it. */
export interface UserProfile {
  name?: string;
  role?: string;
  phone?: string;
}

/** Where one role's session stands. */
export type RoleSession =
  | { status: "signed-in"; profile?: UserProfile }
  /** The temporary password must be changed before the role's screens open. */
  | { status: "password-change" }
  /** A session is saved, but the server couldn't be reached to check it. */
  | { status: "unavailable" };

/**
 * Everything the app needs to know to sign one role in and out.
 *
 * To add a role: write one of these in auth/roles/, then list it in auth/roles/index.ts. The auth
 * context, the sign-in screens and the route guards work from that list and don't change.
 */
export interface RoleAuth {
  /** Unique among the roles. */
  role: string;
  /** The route folder in app/ that only this role can open. */
  area: string;
  areaTitle?: string;
  /** Where the role lands after signing in. */
  home: Href;
  /** Whether a sign-in answer from the server is for this role. */
  accepts(result: MobileLoginResult): boolean;
  /** Saves the session from an answer this role accepts. */
  signIn(result: MobileLoginResult): Promise<RoleSession>;
  /** The session saved on this device, or undefined when there is none that still works. */
  restore(): Promise<RoleSession | undefined>;
  /**
   * Replaces the temporary password and returns the answer to sign in with.
   * Only for roles whose accounts start with one, i.e. that can answer "password-change".
   */
  changeTemporaryPassword?(newPassword: string): Promise<MobileLoginResult>;
  /** Forgets this role's session. Safe to call when it has none. */
  signOut(): Promise<void>;
  /**
   * Reports when the server changes the session while the app is open (undefined = it ended).
   * Only for roles whose requests can find that out. Returns the unsubscribe function.
   */
  watch?(onChange: (session: RoleSession | undefined) => void): () => void;
}
