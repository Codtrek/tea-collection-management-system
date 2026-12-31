import { useEffect } from "react";
import { useRouter } from "expo-router";
import { ActivityIndicator, StyleSheet } from "react-native";

import Screen from "@/components/ui/Screen";
import { landingScreen, useAuth } from "@/auth/AuthContext";
import AuthUnavailableNotice from "@/components/auth/AuthUnavailableNotice";
import { colors } from "@/theme";

export default function Index() {
  const router = useRouter();
  const { state, restoreSession } = useAuth();

  useEffect(() => {
    if (state.status === "signed-out") {
      router.replace(state.loggedOut ? "/auth/login" : "./(onboarding)");
      return;
    }
    const screen = landingScreen(state);
    if (screen) router.replace(screen);
  }, [router, state]);

  if (state.status === "unavailable") {
    return (
      <AuthUnavailableNotice
        onRetry={() => void restoreSession()}
        onSignIn={() => router.replace("/auth/login")}
      />
    );
  }

  // On launch the native splash (held in _layout.tsx) covers this.
  return (
    <Screen style={styles.loading}>
      <ActivityIndicator color={colors.primary} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: {
    alignItems: "center",
    justifyContent: "center",
  },
});