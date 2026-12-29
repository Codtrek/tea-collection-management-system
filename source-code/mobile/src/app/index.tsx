import { useEffect } from "react";
import { useRouter } from "expo-router";
import { ActivityIndicator, StyleSheet } from "react-native";

import Screen from "@/components/ui/Screen";
import { hasSavedOwnerSession } from "@/utils/ownerSession";
import {
  CollectorAuthNotice,
  useCollectorAuth,
} from "@/context/CollectorAuthContext";
import { colors } from "@/theme";

export default function Index() {
  const router = useRouter();
  const { status, loggedOut, restoreSession, activateEstateRole } = useCollectorAuth();

  useEffect(() => {
    if (status === "authenticated") {
      router.replace("/teacollector/teacollectorMobile");
    } else if (status === "password-change") {
      router.replace("/auth/collector-change-password");
    } else if (status === "unauthenticated") {
      if (loggedOut) {
        router.replace("/auth/login");
        return;
      }
      // A saved owner sign-in opens the owner app without the network, so the last known
      // status of each estate is there even with no signal. The owner screens are guarded
      // by the estate role (app/_layout.tsx), so restore that role before going there.
      let active = true;
      void hasSavedOwnerSession()
        .catch(() => false)
        .then(async (owner) => {
          if (!active) return;
          if (!owner) {
            router.replace("./(onboarding)");
            return;
          }
          await activateEstateRole("Estate Owner");
          router.replace("/(estate-owner)/home");
        });
      return () => {
        active = false;
      };
    }
  }, [activateEstateRole, loggedOut, router, status]);

  if (status === "unavailable") {
    return (
      <CollectorAuthNotice
        message="Your saved sign-in was kept, but the server could not be reached. Connect and try again."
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