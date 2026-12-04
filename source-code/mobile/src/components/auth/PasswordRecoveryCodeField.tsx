import { useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";

import { getAuthPalette } from "@/components/auth/authTheme";
import { MobileAuthFeedback } from "@/components/auth/MobileAuthControls";
import AppText from "@/components/ui/AppText";
import { useTheme } from "@/hooks/use-theme";
import { spacing } from "@/theme";

type CodeError =
  | { kind: "format"; message: string }
  | { kind: "invalid" | "expired" };

const verificationErrors = {
  invalid: "That code is incorrect. Check it and try again.",
  expired: "That code has expired. Request a new one.",
};

export default function PasswordRecoveryCodeField({ value, error, onChangeText }: {
  value: string;
  error?: CodeError;
  onChangeText: (value: string) => void;
}) {
  const [focused, setFocused] = useState(false);
  const { isDark } = useTheme();
  const palette = getAuthPalette(isDark);
  const errorMessage = error?.kind === "format" ? error.message : error && verificationErrors[error.kind];

  return (
    <View style={styles.field}>
      <AppText variant="bodySmall" style={[styles.label, { color: palette.textLabel }]}>
        Verification code
      </AppText>
      <View style={styles.input}>
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          aria-hidden
          pointerEvents="none"
          style={styles.cells}
        >
          {Array.from({ length: 6 }, (_, index) => {
            const digit = value[index];
            const active = focused && index === Math.min(value.length, 5);

            return (
              <View
                key={index}
                style={[
                  styles.cell,
                  {
                    backgroundColor: (digit || active) ? palette.surfaceFocused : palette.surface,
                    borderColor: errorMessage
                      ? palette.error
                      : active
                        ? palette.borderFocused
                        : digit
                          ? palette.borderDigit
                          : palette.border,
                  },
                  active && !errorMessage && {
                    boxShadow: `0 0 0 1px ${palette.borderFocused}`,
                  },
                ]}
              >
                <AppText variant="subHeading" style={[styles.digit, { color: palette.textPrimary }]}>
                  {digit ?? ""}
                </AppText>
              </View>
            );
          })}
        </View>
        <TextInput
          accessibilityLabel="Enter 6-digit verification code"
          autoComplete="one-time-code"
          caretHidden
          keyboardType="number-pad"
          maxLength={6}
          onBlur={() => setFocused(false)}
          onChangeText={onChangeText}
          onFocus={() => setFocused(true)}
          style={styles.hiddenInput}
          textContentType="oneTimeCode"
          underlineColorAndroid="transparent"
          value={value}
        />
      </View>
      <MobileAuthFeedback message={errorMessage} isError={Boolean(errorMessage)} minLines={2} />
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: spacing.xs + 2 },
  label: { fontWeight: "600" },
  input: { position: "relative" },
  cells: { flexDirection: "row", gap: spacing.sm },
  cell: {
    flex: 1,
    minWidth: 0,
    minHeight: 56,
    paddingVertical: spacing.sm,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.25,
    borderRadius: 14,
  },
  digit: { fontVariant: ["tabular-nums"] },
  hiddenInput: { ...StyleSheet.absoluteFill, opacity: 0 },
});
