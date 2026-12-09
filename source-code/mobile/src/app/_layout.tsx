// app/_layout.tsx
import { Stack } from "expo-router";
import {
  CollectorAuthProvider,
  useCollectorAuth,
} from "@/context/CollectorAuthContext";
import { PasswordRecoveryProvider } from "@/context/PasswordRecoveryContext";

function RootNavigator() {
  const { status, estateRole } = useCollectorAuth();
  const isCollectorAuthenticated = status === "authenticated";
  const isEstateOwner = estateRole === "Estate Owner";
  const isEstateManager = estateRole === "Estate Manager";
  const isAuthenticated =
    isCollectorAuthenticated || isEstateOwner || isEstateManager;

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: "none",
      }}
    >
      <Stack.Protected guard={!isAuthenticated}>
        <Stack.Screen
          name="index"
          options={{
            title: "Home",
          }}
        />
        <Stack.Screen name="(onboarding)" />
        <Stack.Screen name="auth/login" />
        <Stack.Screen name="auth/collector-login" />
        <Stack.Screen name="auth/register" />
        <Stack.Screen name="auth/forgot-password" />
        <Stack.Screen name="auth/verify-otp" />
        <Stack.Screen name="auth/reset-password" />
        <Stack.Screen name="auth/collector-change-password" />
      </Stack.Protected>

      <Stack.Protected guard={isCollectorAuthenticated}>
        <Stack.Screen
          name="teacollector"
          options={{
            title: "Tea Collector",
          }}
        />
      </Stack.Protected>

      <Stack.Protected guard={isEstateOwner}>
        <Stack.Screen name="(estate-owner)" />
      </Stack.Protected>

      <Stack.Protected guard={isEstateManager}>
        <Stack.Screen name="estate-manager" />
      </Stack.Protected>

      <Stack.Protected guard={isAuthenticated}>
        <Stack.Screen name="(shared)" />
        <Stack.Screen name="auth/change-password" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <CollectorAuthProvider>
      <PasswordRecoveryProvider>
        <RootNavigator />
      </PasswordRecoveryProvider>
    </CollectorAuthProvider>
  );
}
