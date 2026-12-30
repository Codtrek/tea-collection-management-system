import { useLocalSearchParams, useRouter } from "expo-router";

import MobileLoginForm from "@/components/auth/MobileLoginForm";
import MobileLoginScreen from "@/components/auth/MobileLoginScreen";
import { login } from "../services/api/auth.api";
import { useAuth } from "@/auth/AuthContext";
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
  const { signIn } = useAuth();

  async function handleLogIn(phoneNumber: string, password: string) {
    router.replace(await signIn(await login(phoneNumber, password)));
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
