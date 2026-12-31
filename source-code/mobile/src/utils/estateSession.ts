import { jwtDecode } from "jwt-decode";

import type { LoginResult } from "@/app/services/api/auth.api";
import { getStoredValue, removeStoredValue, setStoredValue } from "@/utils/deviceStorage";

/**
 * An estate owner's or manager's session on this device.
 * Phones already hold sessions under these keys, so renaming one would sign people out.
 */
const TOKEN_KEY = "accessToken";
const USER_KEY = "user";
const ACTIVE_ROLE_KEY = "mobileActiveRole";

/** Saves the session after signing in or registering, and makes its role the active one. */
export async function saveEstateSession({ accessToken, user }: LoginResult): Promise<void> {
  await setStoredValue(TOKEN_KEY, accessToken);
  await setStoredValue(USER_KEY, JSON.stringify(user));
  await setStoredValue(ACTIVE_ROLE_KEY, user.role);
}

/**
 * Whether a saved session can open this role's screens straight away (cold start, no network
 * needed): the role is the active one and the token hasn't expired on this phone's clock.
 * The server still checks the token on every request.
 */
export async function hasSavedEstateSession(role: string, now = Date.now()): Promise<boolean> {
  const [activeRole, token, storedUser] = await Promise.all([
    getStoredValue(ACTIVE_ROLE_KEY),
    getStoredValue(TOKEN_KEY),
    getStoredValue(USER_KEY),
  ]);
  if (activeRole !== role || !token || !storedUser) return false;
  try {
    const user = JSON.parse(storedUser) as { role?: unknown };
    const claims = jwtDecode<{ exp?: unknown }>(token);
    return user?.role === role && typeof claims.exp === "number" && claims.exp * 1000 > now;
  } catch {
    return false;
  }
}

/** Whether `token` belongs to the session this role has saved. */
export async function isSavedEstateToken(role: string, token: string): Promise<boolean> {
  return (
    (await getStoredValue(ACTIVE_ROLE_KEY)) === role && (await getStoredValue(TOKEN_KEY)) === token
  );
}

export async function clearEstateSession(): Promise<void> {
  await Promise.all([
    removeStoredValue(TOKEN_KEY),
    removeStoredValue(USER_KEY),
    removeStoredValue(ACTIVE_ROLE_KEY),
  ]);
}
