import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { jwtDecode } from "jwt-decode";

import { clearOwnerCache } from "./ownerCache";

/** The keys mobile sign-in and registration save for an estate owner or manager. */
const TOKEN_KEY = "accessToken";
const USER_KEY = "user";
const ACTIVE_ROLE_KEY = "mobileActiveRole";

async function read(key: string): Promise<string | null> {
  return Platform.OS === "web" ? localStorage.getItem(key) : SecureStore.getItemAsync(key);
}

async function remove(key: string): Promise<void> {
  if (Platform.OS === "web") {
    localStorage.removeItem(key);
    return;
  }
  await SecureStore.deleteItemAsync(key);
}

/**
 * Whether a saved estate-owner sign-in can open the app straight away (cold start, no network
 * needed): the owner role is the active one and the token hasn't expired on this phone's clock.
 * The server still checks the token on every request.
 */
export async function hasSavedOwnerSession(now = Date.now()): Promise<boolean> {
  const [role, token, storedUser] = await Promise.all([
    read(ACTIVE_ROLE_KEY),
    read(TOKEN_KEY),
    read(USER_KEY),
  ]);
  if (role !== "Estate Owner" || !token || !storedUser) return false;
  try {
    const user = JSON.parse(storedUser) as { role?: unknown };
    const claims = jwtDecode<{ exp?: unknown }>(token);
    return (
      user?.role === "Estate Owner" &&
      typeof claims.exp === "number" &&
      claims.exp * 1000 > now
    );
  } catch {
    return false;
  }
}

/** Sign the owner out on this phone: the saved sign-in and the offline copy both go. */
export async function signOutOwner(): Promise<void> {
  await clearOwnerCache();
  await Promise.all([remove(TOKEN_KEY), remove(USER_KEY), remove(ACTIVE_ROLE_KEY)]);
}
