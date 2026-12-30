import { useState } from "react";
import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import {
  MobileAuthAction,
  MobileAuthError,
  MobileAuthFeedback,
  MobileAuthPasswordField,
  MobileAuthSubmit,
} from "@/components/auth/MobileAuthControls";
import MobileLoginScreen, {
  AuthScrollGroup,
} from "@/components/auth/MobileLoginScreen";
import PasswordStrengthMeter from "@/components/ui/PasswordStrengthMeter";
import AuthUnavailableNotice from "@/components/auth/AuthUnavailableNotice";
import type { MobileLoginResult } from "../services/api/auth.api";
import { ApiError, getErrorMessages } from "../services/api/client";
import { useAuth } from "@/auth/AuthContext";
import { spacing } from "@/theme/spacing";

type PasswordFieldErrors = {
  newPassword?: string;
  confirmPassword?: string;
};

/** First sign-in with a temporary password, for every role whose account starts with one. */
export default function ChangeTemporaryPasswordScreen() {
  const router = useRouter();
  const { state, changeTemporaryPassword, signIn, logout, restoreSession } = useAuth();
  const [newPassword, setNewPassword] = useState("");
  const [newPasswordFocused, setNewPasswordFocused] = useState(false);
  const [newPasswordFocusTick, setNewPasswordFocusTick] = useState(0);
  const [confirmPassword, setConfirmPassword] = useState("");
  const [confirmPasswordFocusTick, setConfirmPasswordFocusTick] = useState(0);
  const [fieldErrors, setFieldErrors] = useState<PasswordFieldErrors>({});
  const [formError, setFormError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit() {
    setFormError("");
    const nextFieldErrors: PasswordFieldErrors = {};
    if (!newPassword) {
      nextFieldErrors.newPassword = "Enter a new password.";
    } else if (newPassword.length < 8) {
      nextFieldErrors.newPassword =
        "The new password must be at least 8 characters.";
    } else if (newPassword.length > 72) {
      nextFieldErrors.newPassword =
        "The new password must be no more than 72 characters.";
    }
    if (!confirmPassword) {
      nextFieldErrors.confirmPassword = "Confirm your new password.";
    } else if (confirmPassword !== newPassword) {
      nextFieldErrors.confirmPassword = "Passwords do not match.";
    }
    setFieldErrors(nextFieldErrors);

    if (Object.keys(nextFieldErrors).length > 0) {
      return;
    }

    setLoading(true);
    let result: MobileLoginResult;
    try {
      result = await changeTemporaryPassword(newPassword);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await logout();
        router.replace("/auth/login");
        return;
      }

      const messages = getErrorMessages(error, "Unable to change password.");
      const fieldMessages: PasswordFieldErrors = {};
      const formMessages: string[] = [];

      messages.forEach((message) => {
        if (/new password/i.test(message)) {
          fieldMessages.newPassword = message;
        } else {
          formMessages.push(message);
        }
      });

      setFieldErrors(fieldMessages);
      setFormError(formMessages.join("\n"));
      setLoading(false);
      return;
    }

    try {
      router.replace(await signIn(result));
    } catch {
      setFormError(
        "Your password was updated, but we couldn't save your session. Please sign in with your new password.",
      );
    } finally {
      setLoading(false);
    }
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
    <MobileLoginScreen
      headerAlignment="top-left"
      title="Change temporary password"
      subtitle="Set a new password to continue."
    >
      {state.status === "checking" ? (
        <View style={styles.loading}>
          <MobileAuthFeedback message="Loading your sign-in session..." />
        </View>
      ) : state.status === "password-change" ? (
        <View style={styles.form}>
          <AuthScrollGroup
            focusTrigger={newPasswordFocusTick}
            style={styles.passwordGroup}
          >
            <MobileAuthPasswordField
              label="New Password"
              icon="lock-outline"
              placeholder="Enter new password"
              autoComplete="new-password"
              textContentType="newPassword"
              value={newPassword}
              error={fieldErrors.newPassword}
              onChangeText={(value) => {
                setNewPassword(value);
                setFieldErrors((current) => ({
                  ...current,
                  newPassword: undefined,
                  confirmPassword: undefined,
                }));
              }}
              onFocus={() => {
                setNewPasswordFocused(true);
                setNewPasswordFocusTick((count) => count + 1);
              }}
              onBlur={() => setNewPasswordFocused(false)}
            />
            {newPasswordFocused ? (
              <PasswordStrengthMeter password={newPassword} />
            ) : null}
          </AuthScrollGroup>
          <AuthScrollGroup
            focusTrigger={confirmPasswordFocusTick}
            topOffset={24}
          >
            <MobileAuthPasswordField
              label="Confirm New Password"
              icon="lock-outline"
              placeholder="Confirm new password"
              autoComplete="new-password"
              textContentType="newPassword"
              value={confirmPassword}
              error={fieldErrors.confirmPassword}
              onChangeText={(value) => {
                setConfirmPassword(value);
                setFieldErrors((current) => ({
                  ...current,
                  confirmPassword: undefined,
                }));
              }}
              onFocus={() =>
                setConfirmPasswordFocusTick((count) => count + 1)
              }
            />
          </AuthScrollGroup>

          <MobileAuthError message={formError} />
          <MobileAuthSubmit
            title="Update password"
            loading={loading}
            onPress={handleSubmit}
          />
        </View>
      ) : (
        <View style={styles.form}>
          <MobileAuthError message="Your sign-in session has expired. Please sign in again." />
          <MobileAuthAction
            title="Back to sign in"
            onPress={() => router.replace("/auth/login")}
          />
        </View>
      )}
    </MobileLoginScreen>
  );
}

const styles = StyleSheet.create({
  form: {
    width: "100%",
    gap: spacing.md,
  },
  passwordGroup: { gap: spacing.md },
  loading: { width: "100%" },
});
