import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { getAuthPalette } from "@/components/auth/authTheme";
import {
  MobileAuthAction,
  MobileAuthError,
  MobileAuthSubmit,
} from "@/components/auth/MobileAuthControls";
import MobileLoginScreen from "@/components/auth/MobileLoginScreen";
import PasswordRecoveryCodeField from "@/components/auth/PasswordRecoveryCodeField";
import AppText from "@/components/ui/AppText";
import { usePasswordRecovery } from "@/context/PasswordRecoveryContext";
import { useTheme } from "@/hooks/use-theme";
import { spacing } from "@/theme";
import {
  requestPasswordReset,
  verifyPasswordReset,
} from "../services/api/auth.api";
import { getErrorMessages } from "../services/api/client";

function formatCountdown(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${remainder.toString().padStart(2, "0")}`;
}

export default function VerifyOtpScreen() {
  const router = useRouter();
  const { phoneNumber, nic, userType, setResetToken } =
    usePasswordRecovery();
  const { isDark } = useTheme();
  const palette = getAuthPalette(isDark);
  const [otp, setOtp] = useState("");
  const [otpError, setOtpError] = useState("");
  const [formError, setFormError] = useState("");
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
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

  async function handleVerify() {
    if (!/^\d{6}$/.test(otp)) {
      setOtpError("Enter the 6-digit verification code.");
      return;
    }

    setOtpError("");
    setFormError("");
    try {
      setLoading(true);
      const result = await verifyPasswordReset(phoneNumber, otp);
      setResetToken(result.resetToken);
      router.push("/auth/reset-password");
    } catch (error) {
      setFormError(
        getErrorMessages(error, "Unable to verify the code. Please try again.")
          .join("\n"),
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleResend() {
    if (countdown > 0 || resending) {
      return;
    }

    setResendMessage("");
    setFormError("");
    try {
      setResending(true);
      const result = await requestPasswordReset(phoneNumber, nic);
      if (!result.accepted) {
        setFormError(result.message);
        return;
      }

      setCountdown(60);
      setResendMessage(
        "If an eligible account exists, a new verification code will be available shortly.",
      );
    } catch (error) {
      setFormError(
        getErrorMessages(error, "Unable to resend the code. Please try again.")
          .join("\n"),
      );
    } finally {
      setResending(false);
    }
  }

  if (!phoneNumber || !nic) {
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
      subtitle={`Enter the 6-digit verification code for ${maskedNumber}.`}
    >
      <PasswordRecoveryCodeField
        value={otp}
        error={otpError ? { kind: "format", message: otpError } : undefined}
        onChangeText={(value) => {
          setOtp(value.replace(/\D/g, "").slice(0, 6));
          setOtpError("");
        }}
      />

      <MobileAuthError message={formError} />
      <MobileAuthSubmit
        title="Verify code"
        loading={loading}
        onPress={handleVerify}
      />

      <View style={styles.actions}>
        <MobileAuthAction
          title={
            resending
              ? "Sending code..."
              : countdown > 0
                ? `Resend code in ${formatCountdown(countdown)}`
                : "Resend code"
          }
          disabled={countdown > 0 || resending}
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
        {resendMessage}
      </AppText>
    </MobileLoginScreen>
  );
}

const styles = StyleSheet.create({
  actions: { marginTop: spacing.sm },
  note: { textAlign: "center", marginTop: spacing.sm },
});
