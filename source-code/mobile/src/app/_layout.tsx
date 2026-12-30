// app/_layout.tsx
import { useEffect } from "react";
import { Stack, useSegments } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { AuthProvider, useAuth } from "@/auth/AuthContext";
import { mobileRoles } from "@/auth/roles";
import { PasswordRecoveryProvider } from "@/context/PasswordRecoveryContext";

void SplashScreen.preventAutoHideAsync();

function RootNavigator() {
  const { state } = useAuth();
  const signedInRole = state.status === "signed-in" ? state.role : undefined;

  const segments: string[] = useSegments();
  // The index route ("/") only restores the session and redirects. Keep the native splash up
  // until it has moved on, or until it has a notice to show.
  const isStarting = segments.length === 0 && state.status !== "unavailable";

  useEffect(() => {
    if (!isStarting) SplashScreen.hide();
  }, [isStarting]);

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: "none",
      }}
    >
      <Stack.Protected guard={!signedInRole}>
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
        <Stack.Screen name="auth/change-temporary-password" />
      </Stack.Protected>

      {/* each role's own screens, open only to that role */}
      {mobileRoles.map((role) => (
        <Stack.Protected key={role.role} guard={role === signedInRole}>
          <Stack.Screen name={role.area} options={{ title: role.areaTitle }} />
        </Stack.Protected>
      ))}

      <Stack.Protected guard={!!signedInRole}>
        <Stack.Screen name="(shared)" />
        <Stack.Screen name="auth/change-password" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <AuthProvider roles={mobileRoles}>
      <PasswordRecoveryProvider>
        <RootNavigator />
      </PasswordRecoveryProvider>
    </AuthProvider>
  );
}
