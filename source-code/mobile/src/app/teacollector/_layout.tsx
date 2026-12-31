import { useEffect } from "react";
import { Stack, useRouter } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { landingScreen, useAuth } from "@/auth/AuthContext";
import AuthUnavailableNotice from "@/components/auth/AuthUnavailableNotice";

export default function CollectorLayout() {
  const router = useRouter();
  const { state, restoreSession } = useAuth();

  useEffect(() => {
    if (state.status === "signed-out") {
      router.replace("/auth/login");
    } else if (state.status === "password-change") {
      router.replace(landingScreen(state) ?? "/auth/login");
    }
  }, [router, state]);

  if (state.status === "signed-in") {
    return (
      <Stack
        initialRouteName="teacollectorMobile"
        screenOptions={{
          headerShown: false,
          animation: "none",
        }}
      />
    );
  }

  if (state.status === "unavailable") {
    return (
      <AuthUnavailableNotice
        onRetry={() => void restoreSession()}
        onSignIn={() => router.replace("/auth/login")}
      />
    );
  }

  return (
    <View style={styles.loading}>
      <Text style={styles.loadingText}>Checking Collector sign-in...</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#F7FAF8",
  },
  loadingText: {
    color: "#52645A",
    fontSize: 15,
  },
});
