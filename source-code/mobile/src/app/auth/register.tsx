import { useState } from "react";
import { Platform, StyleSheet, View } from "react-native";
import * as SecureStore from "expo-secure-store";
import { useRouter } from "expo-router";

import { getAuthPalette } from "@/components/auth/authTheme";
import {
  MobileAuthError,
  MobileAuthField,
  MobileAuthLink,
  MobileAuthPasswordField,
  MobileAuthSubmit,
} from "@/components/auth/MobileAuthControls";
import MobileLoginScreen, { AuthScrollGroup } from "@/components/auth/MobileLoginScreen";
import AppText from "@/components/ui/AppText";
import PasswordStrengthMeter from "@/components/ui/PasswordStrengthMeter";
import { useTheme } from "@/hooks/use-theme";
import { spacing } from "@/theme";
import { register } from "../services/api/auth.api";
import { ApiError, getErrorMessages } from "../services/api/client";
import {
  getPhoneNumberError,
  getPhoneNumberResponseError,
} from "@/utils/phoneValidation";

type RegisterFieldErrors = {
  name?: string;
  phoneNumber?: string;
  NIC?: string;
  password?: string;
  confirmPassword?: string;
};

export default function SignUpScreen() {
  const router = useRouter();
  const { isDark } = useTheme();
  const palette = getAuthPalette(isDark);
  const [name, setName] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [NIC, setNIC] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [confirmPasswordTouched, setConfirmPasswordTouched] = useState(false);
  const [passwordFocused, setPasswordFocused] = useState(false);
  const [passwordFocusTick, setPasswordFocusTick] = useState(0);
  const [confirmPasswordFocusTick, setConfirmPasswordFocusTick] = useState(0);
  const [formError, setFormError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<RegisterFieldErrors>({});
  const [loading, setLoading] = useState(false);
  // the factory verifies a new owner before they can sign in (no session is stored here)
  const [received, setReceived] = useState<string | null>(null);
  const passwordsMismatch = confirmPassword !== "" && confirmPassword !== password;

  //this function won't be necessary when running on mobile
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
  async function handleRegister() {
    setFormError("");
    setFieldErrors({});
    setConfirmPasswordTouched(true);

    const normalizedPhoneNumber = phoneNumber.replace(/\s/g, "");
    const normalizedNIC = NIC.trim().toUpperCase();
    const validationErrors: RegisterFieldErrors = {};
    const phoneError = getPhoneNumberError(normalizedPhoneNumber);
    if (phoneError) {
      validationErrors.phoneNumber = phoneError;
    }
    if (!name.trim()) {
      validationErrors.name = "Enter your full name.";
    }
    if (!normalizedNIC) {
      validationErrors.NIC = "Enter your NIC number.";
    } else if (!/^(?:\d{12}|\d{9}[VX])$/.test(normalizedNIC)) {
      validationErrors.NIC = "Enter a valid old or new NIC number.";
    }
    if (!password) {
      validationErrors.password = "Create a password.";
    } else if (password.length < 8) {
      validationErrors.password = "Password must be at least 8 characters.";
    }
    if (!confirmPassword) {
      validationErrors.confirmPassword = "Confirm your password.";
    }
    if (passwordsMismatch || Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      return;
    }

    try {
      setLoading(true);

      const result = await register(
        name,
        normalizedPhoneNumber,
        normalizedNIC,
        password,
        confirmPassword
      );

      // no token until an Officer verifies the account: say so, then send them to sign in
      setReceived(result.message);
    } catch (error) {
      // too many sign-ups from this network (the server allows 5 an hour per address)
      if (error instanceof ApiError && error.status === 429) {
        setFieldErrors({});
        setFormError("Too many sign-up attempts from this network. Please try again later.");
        return;
      }
      const messages = getErrorMessages(error, "Unable to register.");
      const nextFieldErrors: RegisterFieldErrors = {};
      const formMessages: string[] = [];

      messages.forEach((message) => {
        const normalizedMessage = message.toLowerCase();
        let field: keyof RegisterFieldErrors | undefined;

        // the server's one answer when a phone or NIC is already registered (it never says
        // which): show it for the form, not on either field
        if (/couldn.t complete registration/.test(normalizedMessage)) {
          formMessages.push(message);
          return;
        }

        if (/phone/.test(normalizedMessage)) {
          field = "phoneNumber";
        } else if (/nic/.test(normalizedMessage)) {
          field = "NIC";
        } else if (/confirm.?password|match/.test(normalizedMessage)) {
          field = "confirmPassword";
        } else if (/password/.test(normalizedMessage)) {
          field = "password";
        } else if (/name/.test(normalizedMessage)) {
          field = "name";
        }

        if (field) {
          const fieldMessage = field === "phoneNumber"
            ? getPhoneNumberResponseError(message, "register")
            : message;
          nextFieldErrors[field] = [nextFieldErrors[field], fieldMessage]
            .filter(Boolean)
            .filter((value, index, values) => values.indexOf(value) === index)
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

  if (received) {
    return (
      <MobileLoginScreen title="Registration received" headerAlignment="left">
        <AppText variant="body" style={[styles.receivedMessage, { color: palette.textSecondary }]}>
          {received}
        </AppText>
        <MobileAuthSubmit title="Go to sign in" onPress={() => router.replace("/auth/login")} />
      </MobileLoginScreen>
    );
  }

  return (
    <MobileLoginScreen
      title="Create account"
      subtitle="Set up your Harboost estate owner account."
      headerAlignment="left"
    >
      <View style={styles.fields}>
        <MobileAuthField
          label="Full name"
          icon="account-outline"
          placeholder="Kasun Perera"
          autoComplete="name"
          textContentType="name"
          maxLength={32}
          value={name}
          error={fieldErrors.name}
          onChangeText={(value) => {
            setName(value);
            setFieldErrors((current) => ({ ...current, name: undefined }));
          }}
        />

        <MobileAuthField
          label="Phone number"
          icon="phone-outline"
          placeholder="077 123 4567"
          keyboardType="phone-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
          value={phoneNumber}
          error={fieldErrors.phoneNumber}
          onChangeText={(value) => {
            setPhoneNumber(value);
            setFieldErrors((current) => ({ ...current, phoneNumber: undefined }));
          }}
        />

        <MobileAuthField
          label="NIC number"
          icon="card-account-details-outline"
          placeholder="Enter your NIC"
          keyboardType="default"
          autoCapitalize="characters"
          value={NIC}
          helperText="Enter 12 digits, or 9 digits followed by V or X."
          error={fieldErrors.NIC}
          onChangeText={(text) => {
            setNIC(text.toUpperCase());
            setFieldErrors((current) => ({ ...current, NIC: undefined }));
          }}
        />

        <AuthScrollGroup focusTrigger={passwordFocusTick} style={styles.passwordGroup}>
          <MobileAuthPasswordField
            label="Password"
            icon="lock-outline"
            placeholder="Create a password"
            autoComplete="new-password"
            textContentType="newPassword"
            value={password}
            helperText="At least 8 characters"
            error={fieldErrors.password}
            onChangeText={(value) => {
              setPassword(value);
              setFieldErrors((current) => ({ ...current, password: undefined }));
            }}
            onFocus={() => {
              setPasswordFocused(true);
              setPasswordFocusTick((count) => count + 1);
            }}
            onBlur={() => setPasswordFocused(false)}
          />

          {passwordFocused ? <PasswordStrengthMeter password={password} /> : null}
        </AuthScrollGroup>

        <AuthScrollGroup focusTrigger={confirmPasswordFocusTick} topOffset={24}>
          <MobileAuthPasswordField
            label="Confirm password"
            icon="lock-outline"
            placeholder="Re-enter your password"
            autoComplete="new-password"
            textContentType="newPassword"
            value={confirmPassword}
            error={fieldErrors.confirmPassword ?? (
              confirmPasswordTouched && passwordsMismatch ? "Passwords do not match" : undefined
            )}
            onFocus={() => setConfirmPasswordFocusTick((count) => count + 1)}
            onBlur={() => {
              if (confirmPassword) setConfirmPasswordTouched(true);
            }}
            onChangeText={(value) => {
              setConfirmPassword(value);
              setFieldErrors((current) => ({ ...current, confirmPassword: undefined }));
            }}
          />
        </AuthScrollGroup>
      </View>

      <MobileAuthError message={formError} />
      <MobileAuthSubmit title="Create account" loading={loading} onPress={handleRegister} />

      <View style={styles.signinContainer}>
        <AppText variant="bodySmall" style={[styles.signinPrompt, { color: palette.textSecondary }]}>
          Already have an account?
        </AppText>
        <MobileAuthLink href="/auth/login">Sign in</MobileAuthLink>
      </View>
    </MobileLoginScreen>
  );
}

const styles = StyleSheet.create({
  fields: { gap: spacing.md, marginBottom: spacing.sm },
  passwordGroup: { gap: spacing.md },
  receivedMessage: { marginBottom: spacing.md },
  signinContainer: { marginTop: spacing.sm },
  signinPrompt: { textAlign: "center" },
});
