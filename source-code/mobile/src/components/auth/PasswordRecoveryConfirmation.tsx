import { MaterialCommunityIcons } from "@expo/vector-icons";
import { StyleSheet, View } from "react-native";

import { getAuthPalette } from "@/components/auth/authTheme";
import { MobileAuthSubmit } from "@/components/auth/MobileAuthControls";
import MobileLoginScreen from "@/components/auth/MobileLoginScreen";
import { useTheme } from "@/hooks/use-theme";
import { spacing } from "@/theme";

export default function PasswordRecoveryConfirmation({
  onBackToLogin,
}: {
  onBackToLogin: () => void;
}) {
  const { isDark } = useTheme();
  const palette = getAuthPalette(isDark);

  return (
    <MobileLoginScreen
      headerAlignment="top-left"
      title="Password updated"
      subtitle="Your password has been changed. You can now sign in with it."
    >
      <View
        aria-hidden
        style={[
          styles.confirmationIcon,
          { backgroundColor: palette.confirmationBackground },
        ]}
      >
        <MaterialCommunityIcons name="check" size={32} color={palette.confirmationIcon} />
      </View>
      <MobileAuthSubmit title="Back to login" onPress={onBackToLogin} />
    </MobileLoginScreen>
  );
}

const styles = StyleSheet.create({
  confirmationIcon: {
    width: 64,
    height: 64,
    alignSelf: "center",
    justifyContent: "center",
    alignItems: "center",
    borderRadius: 32,
    marginBottom: spacing.md,
  },
});
