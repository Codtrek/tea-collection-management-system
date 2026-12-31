import {
  changeAgentPassword,
  logoutAgent,
  validateAgentSession,
  type AgentLoginResult,
  type AgentProfile,
  type MobileLoginResult,
} from "@/app/services/api/auth.api";
import { ApiError, setAgentAuthFailureHandler, watchTokens } from "@/app/services/api/client";
import type { RoleAuth, RoleSession } from "@/auth/types";
import {
  clearCollectorSession,
  clearCompletedCollectorSession,
  completeCollectorSession,
  getActiveMobileRole,
  getCollectorSession,
  getPendingCollectorSession,
  renewCollectorToken,
  storePendingCollectorSession,
} from "@/utils/collectorSession";

const PASSWORD_CHANGE: RoleSession = { status: "password-change" };

// Several requests can fail together when a session ends; only the first one is acted on.
let ended = false;

function signedIn({ name, role, phone }: AgentProfile): RoleSession {
  ended = false;
  return { status: "signed-in", profile: { name, role, phone } };
}

const isAgentLogin = (result: MobileLoginResult): result is AgentLoginResult => "agent" in result;

export const collectionAgent: RoleAuth = {
  role: "CollectionAgent",
  area: "teacollector",
  areaTitle: "Tea Collector",
  home: "/teacollector/teacollectorMobile",
  accepts: isAgentLogin,

  async signIn(result) {
    if (!isAgentLogin(result)) throw new Error("This sign-in is not for a collection agent.");
    const session = { accessToken: result.accessToken, agent: result.agent };
    if (result.mustChangePassword) {
      await storePendingCollectorSession(session);
      return PASSWORD_CHANGE;
    }
    await completeCollectorSession(session);
    return signedIn(result.agent);
  },

  // The server is asked first: an agent can be suspended or re-assigned at any time.
  async restore() {
    try {
      const activeRole = await getActiveMobileRole();
      const isPending = activeRole === "CollectionAgentPending";
      if (activeRole !== "CollectionAgent" && !isPending) return undefined;

      const readSaved = isPending ? getPendingCollectorSession : getCollectorSession;
      const saved = await readSaved();
      if (!saved) {
        await clearCollectorSession();
        return undefined;
      }

      const { agent, mustChangePassword } = await validateAgentSession(saved.accessToken);
      // read again: the server may have renewed the token with that answer
      const { accessToken } = (await readSaved()) ?? saved;
      const session = { accessToken, agent };
      if (mustChangePassword) {
        await storePendingCollectorSession(session);
        await clearCompletedCollectorSession();
        return PASSWORD_CHANGE;
      }
      await completeCollectorSession(session);
      return signedIn(agent);
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        try {
          await clearCollectorSession();
          return undefined;
        } catch {
          return { status: "unavailable" };
        }
      }
      return { status: "unavailable" };
    }
  },

  async changeTemporaryPassword(newPassword) {
    const waiting = await getPendingCollectorSession();
    if (!waiting) {
      throw new ApiError("Your sign-in session has expired. Please sign in again.", 401);
    }
    const { accessToken } = await changeAgentPassword(waiting.accessToken, newPassword);
    return { accessToken, agent: waiting.agent, mustChangePassword: false };
  },

  async signOut() {
    ended = true;
    const session = (await getCollectorSession()) ?? (await getPendingCollectorSession());
    if (session) {
      // Clearing the phone alone would leave the token working. With no signal it still signs
      // out here, and the token runs out on its own date.
      await logoutAgent(session.accessToken).catch(() => undefined);
    }
    await clearCollectorSession();
  },

  watch(onChange) {
    const stopTokens = watchTokens({ renewed: renewCollectorToken });
    const stopFailures = setAgentAuthFailureHandler(async (error) => {
      if (ended) return;
      ended = true;

      if (error.code === "AGENT_PASSWORD_CHANGE_REQUIRED") {
        const session = await getCollectorSession();
        if (session) {
          await storePendingCollectorSession(session);
          await clearCompletedCollectorSession();
          onChange(PASSWORD_CHANGE);
          return;
        }
      }

      await clearCollectorSession();
      onChange(undefined);
    });
    return () => {
      stopTokens();
      stopFailures();
    };
  },
};
