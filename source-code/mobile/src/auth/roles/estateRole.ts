import type { Href } from "expo-router";

import type { LoginResult, MobileLoginResult } from "@/app/services/api/auth.api";
import { watchTokens } from "@/app/services/api/client";
import type { RoleAuth } from "@/auth/types";
import { getActiveMobileRole } from "@/utils/collectorSession";
import {
  clearEstateSession,
  hasSavedEstateSession,
  isSavedEstateToken,
  saveEstateSession,
} from "@/utils/estateSession";

/** Estate owners and managers sign in the same way; only the role and its screens differ. */
export function createEstateRole({
  role,
  area,
  home,
}: {
  role: string;
  area: string;
  home: Href;
}): RoleAuth {
  const isForRole = (result: MobileLoginResult): result is LoginResult =>
    "user" in result && result.user.role === role;

  return {
    role,
    area,
    home,
    accepts: isForRole,
    async signIn(result) {
      if (!isForRole(result)) throw new Error(`This sign-in is not for the ${role} role.`);
      await saveEstateSession(result);
      return { status: "signed-in" };
    },
    // Opens without the network, so the last known state is there even with no signal.
    async restore() {
      try {
        await getActiveMobileRole(); // fills in the active role for sessions saved by older versions
        return (await hasSavedEstateSession(role)) ? { status: "signed-in" } : undefined;
      } catch {
        return undefined;
      }
    },
    signOut: clearEstateSession,
    watch: (onChange) =>
      watchTokens({
        async refused(token) {
          if (!(await isSavedEstateToken(role, token))) return;
          await clearEstateSession();
          onChange(undefined);
        },
      }),
  };
}
