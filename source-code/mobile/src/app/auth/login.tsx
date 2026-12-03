import { Platform } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as SecureStore from "expo-secure-store";

import MobileLoginForm from "@/components/auth/MobileLoginForm";
import MobileLoginScreen from "@/components/auth/MobileLoginScreen";
import { login } from "../services/api/auth.api";
import { useCollectorAuth } from "@/context/CollectorAuthContext";
import {
  isPasswordRecoveryUserType,
  type PasswordRecoveryUserType,
} from "@/utils/passwordRecovery";

export default function LogInScreen() {
  const router = useRouter();
  const { userType: userTypeParam } = useLocalSearchParams<{
    userType?: string;
  }>();
  const forgotPasswordUserType: PasswordRecoveryUserType =
    isPasswordRecoveryUserType(userTypeParam)
      ? userTypeParam
      : "estate-owner";
  const {
    authenticate,
    beginPasswordChange,
    activateEstateRole,
  } = useCollectorAuth();

  async function persistSession(accessToken: string, user: object) {
    const serializedUser = JSON.stringify(user);
    if (Platform.OS === "web") {
      localStorage.setItem("accessToken", accessToken);
      localStorage.setItem("user", serializedUser);
      return;
    }

    await SecureStore.setItemAsync("accessToken", accessToken);
    await SecureStore.setItemAsync("user", serializedUser);
  }

  async function handleLogIn(phoneNumber: string, password: string) {
    
    const result = await login(phoneNumber, password);

    // Collection Agent login
    if ("agent" in result) {
      const session = {
        accessToken: result.accessToken,
        agent: result.agent,
      };

      if (result.mustChangePassword) {
        await beginPasswordChange(session);
        router.replace("/auth/collector-change-password");
        return;
      }

      await authenticate(session);
      router.replace("/teacollector/teacollectorMobile");
      return;
    }

    // Estate Owner / Estate Manager login
    await persistSession(result.accessToken, result.user);

    switch (result.user.role) {
      case "Estate Owner":
        await activateEstateRole("Estate Owner");
        router.replace("/(estate-owner)/home");
        return;

      case "Estate Manager":
        await activateEstateRole("Estate Manager");
        router.replace("/estate-manager");
        return;

      default:
        throw new Error("This account does not have a mobile dashboard yet.");
    }
  }

  return (
    <MobileLoginScreen headerAlignment="left">
      <MobileLoginForm
        onSubmit={handleLogIn}
        forgotPasswordUserType={forgotPasswordUserType}
      />
    </MobileLoginScreen>
  );
}
