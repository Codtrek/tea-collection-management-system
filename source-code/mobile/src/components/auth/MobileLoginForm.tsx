import { useRef, useState } from "react";
import { StyleSheet, type TextInput, View } from "react-native";

import { getAuthPalette } from "@/components/auth/authTheme";
import {
  MobileAuthError,
  MobileAuthField,
  MobileAuthLink,
  MobileAuthPasswordField,
  MobileAuthSubmit,
} from "@/components/auth/MobileAuthControls";
import AppText from "@/components/ui/AppText";
import { useTheme } from "@/hooks/use-theme";
import { spacing } from "@/theme";
import {
  getPhoneNumberError,
  getPhoneNumberResponseError,
} from "@/utils/phoneValidation";
import { ApiError, getErrorMessages } from "@/app/services/api/client";
import type { PasswordRecoveryUserType } from "@/utils/passwordRecovery";

type LoginFieldErrors = {
  phoneNumber?: string;
  password?: string;
};

interface MobileLoginFormProps {
  onSubmit: (phoneNumber: string, password: string) => Promise<void>;
  submitTitle?: string;
  showForgotPassword?: boolean;
  showRegistration?: boolean;
  forgotPasswordUserType?: PasswordRecoveryUserType;
}

export default function MobileLoginForm({
  onSubmit,
  submitTitle = "Sign in",
  showForgotPassword = true,
  showRegistration = true,
  forgotPasswordUserType,
}: MobileLoginFormProps) {
  const { isDark } = useTheme();
  const palette = getAuthPalette(isDark);
  const passwordRef = useRef<TextInput>(null);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [formError, setFormError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<LoginFieldErrors>({});

  async function handleSubmit() {
    if (loading) return;

    setFormError("");
    setFieldErrors({});

    const validationErrors: LoginFieldErrors = {};
    const normalizedPhoneNumber = phoneNumber.replace(/\s/g, "");
    const phoneError = getPhoneNumberError(normalizedPhoneNumber);
    if (phoneError) {
      validationErrors.phoneNumber = phoneError;
    }
    if (!password) {
      validationErrors.password = "Enter your password.";
    }
    if (Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      return;
    }

    try {
      setLoading(true);
      await onSubmit(normalizedPhoneNumber, password);
    } catch (error) {
      // a new estate owner the factory hasn't verified yet, or turned down: say so on the form
      // (the server only tells this to someone who typed the right password)
      if (
        error instanceof ApiError &&
        (error.code === "REGISTRATION_PENDING" || error.code === "REGISTRATION_REJECTED")
      ) {
        setFieldErrors({});
        setFormError(error.message);
        return;
      }
      const messages = getErrorMessages(error, "Unable to log in.");
      const nextFieldErrors: LoginFieldErrors = {};
      const formMessages: string[] = [];

      messages.forEach((message) => {
        // the server gives one answer for an unknown phone and a wrong password (so it never
        // reveals which numbers have an account): show it for the form, not on either field
        if (/incorrect phone number or password/i.test(message)) {
          formMessages.push(message);
        } else if (/phone number/i.test(message)) {
          const phoneMessage = getPhoneNumberResponseError(message, "login");
          nextFieldErrors.phoneNumber = [nextFieldErrors.phoneNumber, phoneMessage]
            .filter(Boolean)
            .filter((value, index, values) => values.indexOf(value) === index)
            .join("\n");
        } else if (/password/i.test(message)) {
          nextFieldErrors.password = [nextFieldErrors.password, message]
            .filter(Boolean)
            .join("\n");
        } else {
          formMessages.push(message);
        }
      });

      setFieldErrors(nextFieldErrors);
      setFormError(formMessages.join("\n"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <View style={styles.form}>
      <View style={styles.fields}>
        <MobileAuthField
          label="Phone number"
          icon="phone-outline"
          placeholder="Enter phone number"
          keyboardType="phone-pad"
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => passwordRef.current?.focus()}
          value={phoneNumber}
          error={fieldErrors.phoneNumber}
          onChangeText={(value) => {
            setPhoneNumber(value);
            setFieldErrors((current) => ({ ...current, phoneNumber: undefined }));
          }}
        />

        <MobileAuthPasswordField
          ref={passwordRef}
          label="Password"
          icon="lock-outline"
          placeholder="Enter password"
          returnKeyType="done"
          submitBehavior="submit"
          onSubmitEditing={handleSubmit}
          value={password}
          error={fieldErrors.password}
          onChangeText={(value) => {
            setPassword(value);
            setFieldErrors((current) => ({ ...current, password: undefined }));
          }}
        />
      </View>

      {showForgotPassword ? (
        <MobileAuthLink
          href={
            forgotPasswordUserType
              ? {
                  pathname: "/auth/forgot-password",
                  params: { userType: forgotPasswordUserType },
                }
              : "/auth/forgot-password"
          }
          alignRight
        >
          Forgot password?
        </MobileAuthLink>
      ) : null}

      <MobileAuthError message={formError} />
      <MobileAuthSubmit title={submitTitle} loading={loading} onPress={handleSubmit} />

      {showRegistration ? (
        <View style={styles.registerContainer}>
          <AppText variant="bodySmall" style={[styles.registrationText, { color: palette.textSecondary }]}>
            Estate Owner Registration?
          </AppText>
          <MobileAuthLink href="/auth/register">Create an account</MobileAuthLink>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  form: {
    width: "100%",
  },
  fields: { gap: spacing.md },
  registerContainer: {
    marginTop: spacing.sm,
  },
  registrationText: { textAlign: "center" },
});
