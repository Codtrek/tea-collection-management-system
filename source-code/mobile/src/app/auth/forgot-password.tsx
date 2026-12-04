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
  findRecoveryUserMatch,
  getRecoveryNicError,
  normalizeRecoveryPhone,
} from "@/utils/passwordRecoveryMatch";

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
  const { startRecovery } = usePasswordRecovery();

  function handleSendOtp() {
    setFormError("");
    const nextNicError = getRecoveryNicError(nic);
    const normalizedPhone = normalizeRecoveryPhone(phoneNumber);
    const nextPhoneError = getPhoneNumberError(normalizedPhone);

    setNicError(nextNicError ?? "");
    setPhoneError(nextPhoneError ?? "");

    if (nextNicError || nextPhoneError) {
      return;
    }

    const matchedUser = findRecoveryUserMatch(nic, normalizedPhone);
    if (!matchedUser) {
      setFormError("NIC number and phone number do not match any single account.");
      return;
    }

    startRecovery(matchedUser.userType ?? initialUserType, matchedUser.phoneNumber);
    router.push("/auth/verify-otp");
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
            accessibilityHint="Sri Lanka country code plus 94. Enter your 10-digit mobile number starting with 07."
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
      <MobileAuthSubmit title="Continue" onPress={handleSendOtp} />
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
