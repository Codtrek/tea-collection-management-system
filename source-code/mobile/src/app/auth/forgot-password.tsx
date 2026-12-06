import { useRef, useState } from "react";
import { StyleSheet, type TextInput, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";

import {
  MobileAuthAction,
  MobileAuthError,
  MobileAuthField,
  MobileAuthSubmit,
} from "@/components/auth/MobileAuthControls";
import MobileLoginScreen, { AuthScrollGroup } from "@/components/auth/MobileLoginScreen";
import { usePasswordRecovery } from "@/context/PasswordRecoveryContext";
import { spacing } from "@/theme";
import { getPhoneNumberError } from "@/utils/phoneValidation";
import {
  getPasswordRecoveryLoginHref,
  isPasswordRecoveryUserType,
} from "@/utils/passwordRecovery";
import {
  getPasswordRecoveryNicError,
  normalizePasswordRecoveryNic,
} from "@/utils/passwordRecoveryValidation";
import { requestPasswordReset } from "../services/api/auth.api";
import { getErrorMessages } from "../services/api/client";

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const phoneRef = useRef<TextInput>(null);
  const { userType: userTypeParam } = useLocalSearchParams<{
    userType?: string;
  }>();
  const initialUserType = isPasswordRecoveryUserType(userTypeParam)
    ? userTypeParam
    : "estate-owner";
  const [nic, setNic] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [nicError, setNicError] = useState("");
  const [phoneError, setPhoneError] = useState("");
  const [formError, setFormError] = useState("");
  const [phoneFocusTick, setPhoneFocusTick] = useState(0);
  const [loading, setLoading] = useState(false);
  const { startRecovery } = usePasswordRecovery();

  async function handleSendOtp() {
    if (loading) return;
    setFormError("");
    const submittedNic = normalizePasswordRecoveryNic(nic);
    const submittedPhone = phoneNumber.trim();
    const nextNicError = getPasswordRecoveryNicError(submittedNic);
    const nextPhoneError = getPhoneNumberError(submittedPhone);

    setNicError(nextNicError ?? "");
    setPhoneError(nextPhoneError ?? "");

    if (nextNicError || nextPhoneError) {
      return;
    }

    try {
      setLoading(true);
      const result = await requestPasswordReset(submittedPhone, submittedNic);
      if (!result.accepted) {
        setFormError(result.message);
        return;
      }

      startRecovery(initialUserType, submittedPhone, submittedNic);
      router.push("/auth/verify-otp");
    } catch (error) {
      setFormError(
        getErrorMessages(
          error,
          "Unable to start password recovery. Please try again.",
        ).join("\n"),
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <MobileLoginScreen
      headerAlignment="top-left"
      title="Forgot password?"
      subtitle="Enter the NIC number and phone number linked to your Harboost account."
    >
      <View style={styles.fields}>
        <MobileAuthField
          label="NIC number"
          icon="card-account-details-outline"
          placeholder="Enter your NIC"
          keyboardType="default"
          autoCapitalize="characters"
          helperText="Enter 12 digits, or 9 digits followed by V or X."
          feedbackLines={2}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => phoneRef.current?.focus()}
          value={nic}
          error={nicError}
          onChangeText={(text) => {
            setNic(text.toUpperCase());
            setNicError("");
            setFormError("");
          }}
        />

        <AuthScrollGroup focusTrigger={phoneFocusTick} topOffset={24}>
          <MobileAuthField
            ref={phoneRef}
            label="Phone number"
            icon="phone-outline"
            placeholder="0712345678"
            accessibilityHint="Enter your 10-digit local mobile number starting with 07."
            helperText="Use a 10-digit number starting with 07."
            feedbackLines={2}
            keyboardType="phone-pad"
            textContentType="telephoneNumber"
            autoComplete="tel"
            maxLength={15}
            returnKeyType="done"
            submitBehavior="submit"
            onSubmitEditing={handleSendOtp}
            onFocus={() => setPhoneFocusTick((count) => count + 1)}
            value={phoneNumber}
            error={phoneError}
            onChangeText={(value) => {
              setPhoneNumber(value.replace(/[^\d+\s-]/g, ""));
              setPhoneError("");
              setFormError("");
            }}
          />
        </AuthScrollGroup>
      </View>

      <MobileAuthError message={formError} />
      <MobileAuthSubmit title="Continue" loading={loading} onPress={handleSendOtp} />
      <MobileAuthAction
        title="Back to login"
        onPress={() => router.replace(getPasswordRecoveryLoginHref(initialUserType))}
      />
    </MobileLoginScreen>
  );
}

const styles = StyleSheet.create({
  fields: { gap: spacing.sm, marginBottom: spacing.xs },
});
