import { useRouter } from "expo-router";

import MobileLoginForm from "@/components/auth/MobileLoginForm";
import MobileLoginScreen from "@/components/auth/MobileLoginScreen";
import { loginAgent } from "../services/api/auth.api";
import { useCollectorAuth } from "@/context/CollectorAuthContext";

export default function CollectorLoginScreen() {
  const router = useRouter();
  const { authenticate, beginPasswordChange } = useCollectorAuth();

  async function handleLogin(phoneNumber: string, password: string) {
    const result = await loginAgent(phoneNumber, password);
    const session = { accessToken: result.accessToken, agent: result.agent };

    if (result.mustChangePassword) {
      await beginPasswordChange(session);
      router.replace("/auth/collector-change-password");
      return;
    }

    await authenticate(session);
    router.replace("/teacollector/teacollectorMobile");
  }

  return (
    <MobileLoginScreen headerAlignment="left">
      <MobileLoginForm
        onSubmit={handleLogin}
        showRegistration={false}
        forgotPasswordUserType="collection-agent"
      />
    </MobileLoginScreen>
  );
}
