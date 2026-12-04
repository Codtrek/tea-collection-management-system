import { StyleSheet, View } from "react-native";

import AppText from "./AppText";
import { useTheme } from "@/hooks/use-theme";
import { colors, spacing } from "@/theme";

interface PasswordStrengthMeterProps {
  password: string;
}

const strengthStates = ["Weak", "Fair", "Good", "Strong"];

function getStrength(password: string) {
  const score = [
    password.length >= 8,
    /[a-z]/.test(password),
    /[A-Z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9]/.test(password),
  ].filter(Boolean).length;

  if (score <= 1) return { level: 1, label: strengthStates[0], color: colors.error };
  if (score <= 2) return { level: 2, label: strengthStates[1], color: colors.warning };
  if (score <= 4) return { level: 3, label: strengthStates[2], color: colors.primary };
  return { level: 4, label: strengthStates[3], color: colors.success };
}

export default function PasswordStrengthMeter({ password }: PasswordStrengthMeterProps) {
  const strength = getStrength(password);
  const { colors: theme } = useTheme();

  return (
    <View>
      <View style={styles.header}>
        <AppText variant="caption" style={[styles.label, { color: theme.textSecondary }]}>
          Password strength
        </AppText>
        <AppText variant="caption" style={[styles.value, { color: theme.textPrimary }]}>
          {strength.label}
        </AppText>
      </View>

      <View style={styles.bar} accessibilityLabel={`Password strength: ${strength.label}`}>
        {strengthStates.map((state, index) => (
          <View
            key={state}
            style={[
              styles.segment,
              { backgroundColor: index < strength.level ? strength.color : theme.border },
            ]}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.xs,
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: spacing.sm,
  },

  label: {
    flexShrink: 1,
    fontWeight: "600",
  },

  value: {
    fontWeight: "700",
  },

  bar: {
    flexDirection: "row",
    width: "100%",
    height: 5,
    gap: spacing.xs,
  },

  segment: {
    flex: 1,
    borderRadius: 999,
  },

});
