import { useState, type ReactNode } from "react";
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import GreenLogo from "@/assets/brand/logo&wordmark/png/FullLogoGreen.png";
import WhiteLogo from "@/assets/brand/logo&wordmark/png/FullLogoWhite.png";
import { AppText } from "@/components/ui";
import { useTheme } from "@/hooks/use-theme";
import { spacing } from "@/theme";

const logoAspectRatio = 3500 / 750;

interface MobileLoginScreenProps {
  children: ReactNode;
  title?: string;
  compact?: boolean;
}

export default function MobileLoginScreen({
  children,
  title = "Welcome back",
  compact = false,
}: MobileLoginScreenProps) {
  const { colors, isDark } = useTheme();
  const { height, width } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  const [viewportHeight, setViewportHeight] = useState<number>();
  const availableHeight = viewportHeight ?? height;
  const roomy = !compact && availableHeight >= 720;
  const compactLogo = compact || availableHeight < 480;
  const logoWidth = Math.max(0, Math.min(compactLogo ? 196 : 224, width - left - right - spacing.lg * 2));

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.fill}
      >
        <ScrollView
          onLayout={({ nativeEvent }) => setViewportHeight(nativeEvent.layout.height)}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.scrollContent,
            roomy && styles.roomyContent,
            compact && styles.compactContent,
          ]}
        >
          {roomy && <View style={styles.topSpace} />}
          <View style={styles.page}>
            <View style={[styles.header, compact && styles.compactHeader]}>
              <Image
                source={isDark ? WhiteLogo : GreenLogo}
                accessible
                accessibilityLabel="Harboost"
                style={{
                  width: logoWidth,
                  height: logoWidth / logoAspectRatio,
                  marginBottom: compactLogo ? spacing.sm : spacing.md,
                }}
                resizeMode="contain"
              />
              <AppText
                accessibilityRole="header"
                variant="heading"
                style={[styles.centeredText, { color: colors.textPrimary }]}
              >
                {title}
              </AppText>
              {!compact && (
                <AppText style={[styles.centeredText, { color: colors.textSecondary }]}>
                  Sign in with your phone number.
                </AppText>
              )}
            </View>
            {children}
          </View>
          {roomy && <View style={styles.bottomSpace} />}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  fill: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.lg,
  },
  roomyContent: { paddingTop: spacing.lg * 2, paddingBottom: spacing.xl },
  compactContent: { paddingTop: spacing.md },
  topSpace: { flexGrow: 1, maxHeight: 56 },
  bottomSpace: { flexGrow: 2 },
  page: { width: "100%", maxWidth: 440, alignSelf: "center" },
  header: { alignItems: "center", gap: spacing.xs, marginBottom: spacing.lg },
  compactHeader: { marginBottom: spacing.md },
  centeredText: { alignSelf: "stretch", textAlign: "center" },
});
