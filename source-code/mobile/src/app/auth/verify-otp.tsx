import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { getAuthPalette } from "@/components/auth/authTheme";
import { MobileAuthAction, MobileAuthSubmit } from "@/components/auth/MobileAuthControls";
import MobileLoginScreen from "@/components/auth/MobileLoginScreen";
import PasswordRecoveryCodeField from "@/components/auth/PasswordRecoveryCodeField";
import AppText from "@/components/ui/AppText";
import { usePasswordRecovery } from "@/context/PasswordRecoveryContext";
import { useTheme } from "@/hooks/use-theme";
import { spacing } from "@/theme";

function formatCountdown(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${remainder.toString().padStart(2, "0")}`;
}

export default function VerifyOtpScreen() {
  const router = useRouter();
  const { phoneNumber, userType } = usePasswordRecovery();
  const { isDark } = useTheme();
  const palette = getAuthPalette(isDark);
  const [otp, setOtp] = useState("");
  const [otpError, setOtpError] = useState("");
  const [countdown, setCountdown] = useState(60);
  const [resendMessage, setResendMessage] = useState("");

  useEffect(() => {
    if (countdown === 0) {
      return;
    }

    const timer = setTimeout(() => {
      setCountdown((current) => current - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  function handleVerify() {
    if (!/^\d{6}$/.test(otp)) {
      setOtpError("Enter the 6-digit verification code.");
      return;
    }

    setOtpError("");
    // Temporary UI mock: accept any six-digit code until an OTP API is added.
    router.push("/auth/reset-password");
  }

  function handleResend() {
    if (countdown > 0) {
      return;
    }

    // Temporary UI mock: restart the timer without sending an SMS.
    setCountdown(60);
    setResendMessage("");
  }

  if (!phoneNumber) {
    return (
      <MobileLoginScreen
        headerAlignment="top-left"
        title="Verify your number"
        subtitle="Start a password recovery request first."
      >
        <MobileAuthSubmit
          title="Back to forgot password"
          onPress={() => router.replace("/auth/forgot-password")}
        />
      </MobileLoginScreen>
    );
  }

  const maskedNumber = `+94\u00a0••\u00a0•••\u00a0••${phoneNumber.slice(-2)}`;

  return (
    <MobileLoginScreen
      headerAlignment="top-left"
      title="Verify your number"
      subtitle={`Enter the verification code sent to ${maskedNumber}.`}
    >
      <PasswordRecoveryCodeField
        value={otp}
        error={otpError ? { kind: "format", message: otpError } : undefined}
        onChangeText={(value) => {
          setOtp(value.replace(/\D/g, "").slice(0, 6));
          setOtpError("");
        }}
      />

      <MobileAuthSubmit title="Verify code" onPress={handleVerify} />

      <View style={styles.actions}>
        <MobileAuthAction
          title={countdown > 0 ? `Resend code in ${formatCountdown(countdown)}` : "Resend code"}
          disabled={countdown > 0}
          onPress={handleResend}
        />
        <MobileAuthAction
          title="Change phone number"
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace({
                pathname: "/auth/forgot-password",
                params: userType ? { userType } : undefined,
              });
            }
          }}
        />
      </View>
      <AppText
        accessibilityLiveRegion="polite"
        variant="bodySmall"
        style={[styles.note, { color: palette.textSecondary }]}
      >
        
      </AppText>
    </MobileLoginScreen>
  );
}

const styles = StyleSheet.create({
  actions: { marginTop: spacing.sm },
  note: { textAlign: "center", marginTop: spacing.sm },
});
