import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Href } from "expo-router";

import type { MobileLoginResult } from "@/app/services/api/auth.api";
import type { RoleAuth, RoleSession, UserProfile } from "@/auth/types";

/** The app's one answer to "who is signed in?", whatever their role. */
export type AuthState =
  | { status: "checking" }
  /** `loggedOut`: they were signed in until now, so show sign-in rather than onboarding. */
  | { status: "signed-out"; loggedOut: boolean }
  | (RoleSession & { role: RoleAuth });

interface AuthContextValue {
  state: AuthState;
  profile?: UserProfile;
  /** Saves the session from a sign-in answer and returns the screen to open next. */
  signIn: (result: MobileLoginResult) => Promise<Href>;
  /** Replaces the temporary password; pass the answer to `signIn` to continue. */
  changeTemporaryPassword: (newPassword: string) => Promise<MobileLoginResult>;
  logout: () => Promise<void>;
  restoreSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

/** The screen a signed-in user belongs on, or undefined when nobody is signed in. */
export function landingScreen(state: AuthState): Href | undefined {
  if (state.status === "signed-in") return state.role.home;
  if (state.status === "password-change") return "/auth/change-temporary-password";
  return undefined;
}

/** Knows no role by name: `roles` says how each one signs in, restores and signs out. */
export function AuthProvider({
  roles,
  children,
}: {
  roles: readonly RoleAuth[];
  children: ReactNode;
}) {
  const [state, setState] = useState<AuthState>({ status: "checking" });

  const signIn = useCallback(
    async (result: MobileLoginResult) => {
      const role = roles.find((candidate) => candidate.accepts(result));
      if (!role) throw new Error("This account does not have a mobile dashboard yet.");

      const next: AuthState = { ...(await role.signIn(result)), role };
      setState(next);
      return landingScreen(next) ?? role.home;
    },
    [roles],
  );

  const changeTemporaryPassword = useCallback(
    async (newPassword: string) => {
      if (state.status !== "password-change" || !state.role.changeTemporaryPassword) {
        throw new Error("There is no temporary password to change.");
      }
      return state.role.changeTemporaryPassword(newPassword);
    },
    [state],
  );

  const logout = useCallback(async () => {
    for (const role of roles) await role.signOut();
    setState({ status: "signed-out", loggedOut: true });
  }, [roles]);

  const restoreSession = useCallback(async () => {
    setState({ status: "checking" });
    for (const role of roles) {
      const session = await role.restore();
      if (session) {
        setState({ ...session, role });
        return;
      }
    }
    setState({ status: "signed-out", loggedOut: false });
  }, [roles]);

  useEffect(() => {
    const unsubscribes = roles.map((role) =>
      role.watch?.((session) =>
        setState((current) => {
          // a late answer about a role that is no longer the one signed in
          if (!("role" in current) || current.role !== role) return current;
          return session ? { ...session, role } : { status: "signed-out", loggedOut: true };
        }),
      ),
    );
    return () => unsubscribes.forEach((unsubscribe) => unsubscribe?.());
  }, [roles]);

  useEffect(() => {
    void Promise.resolve().then(restoreSession);
  }, [restoreSession]);

  const value = useMemo(
    () => ({
      state,
      profile: state.status === "signed-in" ? state.profile : undefined,
      signIn,
      changeTemporaryPassword,
      logout,
      restoreSession,
    }),
    [state, signIn, changeTemporaryPassword, logout, restoreSession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider.");
  return context;
}
