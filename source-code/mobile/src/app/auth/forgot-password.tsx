import { useState } from "react";
import { StyleSheet } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";

import { MobileAuthAction, MobileAuthField, MobileAuthSubmit } from "@/components/auth/MobileAuthControls";
import MobileLoginScreen from "@/components/auth/MobileLoginScreen";
import AppText from "@/components/ui/AppText";
import { usePasswordRecovery } from "@/context/PasswordRecoveryContext";
import { useTheme } from "@/hooks/use-theme";
import { spacing } from "@/theme";
import { getPhoneNumberError } from "@/utils/phoneValidation";
import {
  getPasswordRecoveryLoginHref,
  isPasswordRecoveryUserType,
} from "@/utils/passwordRecovery";

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const { colors: theme } = useTheme();
  const { userType: userTypeParam } = useLocalSearchParams<{
    userType?: string;
  }>();
  const initialUserType = isPasswordRecoveryUserType(userTypeParam)
    ? userTypeParam
    : "estate-owner";
  const [phoneNumber, setPhoneNumber] = useState("");
  const [phoneError, setPhoneError] = useState("");
  const { startRecovery } = usePasswordRecovery();

  function handleSendOtp() {
    const error = getPhoneNumberError(phoneNumber);
    setPhoneError(error ?? "");
    if (error) {
      return;
    }

    startRecovery(initialUserType, phoneNumber.trim());
    router.push("/auth/verify-otp");
  }

  return (
    <MobileLoginScreen
      headerAlignment="top-left"
      title="Forgot password?"
      subtitle="Enter the phone number linked to your Harboost account."
    >
      <MobileAuthField
        label="Phone number"
        icon="phone-outline"
        placeholder="0712345678"
        accessibilityHint="Sri Lanka country code plus 94. Enter your 10-digit mobile number starting with 07."
        helperText="Use a 10-digit number starting with 07."
        feedbackLines={2}
        keyboardType="phone-pad"
        textContentType="telephoneNumber"
        autoComplete="tel"
        maxLength={10}
        value={phoneNumber}
        error={phoneError}
        onChangeText={(value) => {
          setPhoneNumber(value.replace(/\D/g, ""));
          setPhoneError("");
        }}
      />

      <MobileAuthSubmit title="Continue" onPress={handleSendOtp} />
      <MobileAuthAction
        title="Back to login"
        onPress={() => router.replace(getPasswordRecoveryLoginHref(initialUserType))}
      />
    </MobileLoginScreen>
  );
}

const styles = StyleSheet.create({
  note: { marginBottom: spacing.sm },
});
