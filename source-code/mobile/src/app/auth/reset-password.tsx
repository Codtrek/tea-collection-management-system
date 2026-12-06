import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import {
  MobileAuthError,
  MobileAuthPasswordField,
  MobileAuthSubmit,
} from "@/components/auth/MobileAuthControls";
import MobileLoginScreen, { AuthScrollGroup } from "@/components/auth/MobileLoginScreen";
import PasswordRecoveryConfirmation from "@/components/auth/PasswordRecoveryConfirmation";
import PasswordStrengthMeter from "@/components/ui/PasswordStrengthMeter";
import { usePasswordRecovery } from "@/context/PasswordRecoveryContext";
import { spacing } from "@/theme";
import { getPasswordRecoveryLoginHref } from "@/utils/passwordRecovery";
import { confirmPasswordReset } from "../services/api/auth.api";
import { getErrorMessages } from "../services/api/client";

interface PasswordErrors {
  newPassword?: string;
  confirmPassword?: string;
}

export default function ResetPasswordScreen() {
  const router = useRouter();
  const { userType, phoneNumber, resetToken, clearRecovery } =
    usePasswordRecovery();
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [confirmPasswordTouched, setConfirmPasswordTouched] = useState(false);
  const [passwordFocused, setPasswordFocused] = useState(false);
  const [passwordFocusTick, setPasswordFocusTick] = useState(0);
  const [confirmPasswordFocusTick, setConfirmPasswordFocusTick] = useState(0);
  const [errors, setErrors] = useState<PasswordErrors>({});
  const [resetComplete, setResetComplete] = useState(false);
  const [formError, setFormError] = useState("");
  const [loading, setLoading] = useState(false);
  const redirectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const passwordsMismatch = confirmPassword !== "" && confirmPassword !== newPassword;

  useEffect(
    () => () => {
      if (redirectTimer.current) {
        clearTimeout(redirectTimer.current);
      }
    },
    [],
  );

  function returnToLogin() {
    if (!userType) return;
    if (redirectTimer.current) {
      clearTimeout(redirectTimer.current);
      redirectTimer.current = null;
    }

    const loginHref = getPasswordRecoveryLoginHref(userType);
    clearRecovery();
    router.replace(loginHref);
  }

  async function handleResetPassword() {
    setConfirmPasswordTouched(true);
    setFormError("");
    const nextErrors: PasswordErrors = {};
    if (!newPassword) {
      nextErrors.newPassword = "Create a password.";
    } else if (newPassword.length < 8) {
      nextErrors.newPassword = "Password must be at least 8 characters.";
    }

    if (!confirmPassword) {
      nextErrors.confirmPassword = "Confirm your password.";
    } else if (confirmPassword !== newPassword) {
      nextErrors.confirmPassword = "Passwords do not match";
    }

    setErrors(nextErrors);
    if (
      passwordsMismatch ||
      Object.keys(nextErrors).length > 0 ||
      !userType ||
      !resetToken
    ) {
      return;
    }

    try {
      setLoading(true);
      await confirmPasswordReset(
        phoneNumber,
        resetToken,
        newPassword,
        confirmPassword,
      );
      setResetComplete(true);
      redirectTimer.current = setTimeout(returnToLogin, 900);
    } catch (error) {
      setFormError(
        getErrorMessages(
          error,
          "Unable to update your password. Please try again.",
        ).join("\n"),
      );
    } finally {
      setLoading(false);
    }
  }

  if (!userType || !phoneNumber || !resetToken) {
    return (
      <MobileLoginScreen
        headerAlignment="top-left"
        title="Reset password"
        subtitle="Start a password recovery request first."
      >
        <MobileAuthSubmit
          title="Back to forgot password"
          onPress={() => router.replace("/auth/forgot-password")}
        />
      </MobileLoginScreen>
    );
  }

  if (resetComplete) {
    return <PasswordRecoveryConfirmation onBackToLogin={returnToLogin} />;
  }

  return (
    <MobileLoginScreen
      headerAlignment="top-left"
      title="Create a new password"
      subtitle="Choose a new password for your Harboost account."
    >
      <View style={styles.fields}>
        <AuthScrollGroup focusTrigger={passwordFocusTick} style={styles.passwordGroup}>
          <MobileAuthPasswordField
            label="New password"
            icon="lock-outline"
            helperText="At least 8 characters"
            feedbackLines={1}
            placeholder="Enter new password"
            autoComplete="new-password"
            textContentType="newPassword"
            value={newPassword}
            error={errors.newPassword}
            onChangeText={(value) => {
              setNewPassword(value);
              setErrors((current) => ({
                ...current,
                newPassword: undefined,
                confirmPassword: undefined,
              }));
            }}
            onFocus={() => {
              setPasswordFocused(true);
              setPasswordFocusTick((count) => count + 1);
            }}
            onBlur={() => setPasswordFocused(false)}
          />

          {passwordFocused ? <PasswordStrengthMeter password={newPassword} /> : null}
        </AuthScrollGroup>

        <AuthScrollGroup focusTrigger={confirmPasswordFocusTick} topOffset={24}>
          <MobileAuthPasswordField
            label="Confirm new password"
            icon="lock-outline"
            feedbackLines={1}
            placeholder="Confirm new password"
            autoComplete="new-password"
            textContentType="newPassword"
            value={confirmPassword}
            error={errors.confirmPassword ?? (
              confirmPasswordTouched && passwordsMismatch ? "Passwords do not match" : undefined
            )}
            onFocus={() => setConfirmPasswordFocusTick((count) => count + 1)}
            onBlur={() => {
              if (confirmPassword) setConfirmPasswordTouched(true);
            }}
            onChangeText={(value) => {
              setConfirmPassword(value);
              setErrors((current) => ({
                ...current,
                confirmPassword: undefined,
              }));
            }}
          />
        </AuthScrollGroup>
      </View>

      <MobileAuthError message={formError} />
      <MobileAuthSubmit
        title="Update password"
        loading={loading}
        onPress={handleResetPassword}
      />
    </MobileLoginScreen>
  );
}

const styles = StyleSheet.create({
  fields: { gap: spacing.md },
  passwordGroup: { gap: spacing.md },
  note: { marginTop: spacing.md, textAlign: "center" },
});
