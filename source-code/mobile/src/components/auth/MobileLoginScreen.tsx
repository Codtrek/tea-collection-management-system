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
import { SafeAreaView } from "react-native-safe-area-context";

import wordmark from "@/assets/brand/wordmark/png/wordmarkGreen.png";
import { getAuthPalette } from "@/components/auth/authTheme";
import GreenBrandMark from "@/components/onboarding/GreenBrandMark";
import { AppText } from "@/components/ui";
import { useTheme } from "@/hooks/use-theme";
import { spacing } from "@/theme";

interface MobileLoginScreenProps {
  children: ReactNode;
  title?: string;
  compact?: boolean;
  subtitle?: string;
  headerAlignment?: "center" | "left" | "top-left";
}

export default function MobileLoginScreen({
  children,
  title = "Welcome back",
  compact = false,
  subtitle,
  headerAlignment = "center",
}: MobileLoginScreenProps) {
  const { isDark } = useTheme();
  const palette = getAuthPalette(isDark);
  const { height } = useWindowDimensions();
  const [viewportHeight, setViewportHeight] = useState<number>();
  const availableHeight = viewportHeight ?? height;
  const leftAligned = headerAlignment !== "center";
  const roomy = !leftAligned && !compact && availableHeight >= 720;

  const brandLogo = (
    <View style={[styles.brandBar, !leftAligned && styles.centeredBrandBar]}>
      <View style={styles.logo} accessibilityLabel="Harboost">
        <View style={styles.brandMark}>
          <GreenBrandMark />
        </View>
        <Image
          source={wordmark}
          resizeMode="contain"
          tintColor={palette.wordmarkTint}
          style={styles.wordmark}
        />
      </View>
    </View>
  );

  const heading = title || subtitle ? (
    <View style={[styles.headingGroup, !leftAligned && styles.centeredHeadingGroup]}>
      {title ? (
        <AppText
          accessibilityRole="header"
          style={[
            styles.title,
            !leftAligned && styles.centeredText,
            { color: palette.textPrimary },
          ]}
        >
          {title}
        </AppText>
      ) : null}
      {subtitle ? (
        <AppText
          style={[
            styles.subtitle,
            !leftAligned && styles.centeredText,
            { color: palette.textSecondary },
          ]}
        >
          {subtitle}
        </AppText>
      ) : null}
    </View>
  ) : null;

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: palette.background }]}>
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
            leftAligned && styles.leftScrollContent,
            roomy && styles.roomyContent,
            compact && styles.compactContent,
          ]}
        >
          {roomy && <View style={styles.topSpace} />}
          <View style={styles.page}>
            {leftAligned ? (
              <>
                {brandLogo}
                {heading}
                <View style={styles.formBody}>{children}</View>
              </>
            ) : (
              <>
                <View style={[styles.header, compact && styles.compactHeader]}>
                  {brandLogo}
                  {heading}
                </View>
                {children}
              </>
            )}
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
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: spacing.xl,
  },
  leftScrollContent: {
    paddingTop: 12,
    paddingBottom: spacing.xl,
  },
  roomyContent: { paddingTop: spacing.lg * 2, paddingBottom: spacing.xl },
  compactContent: { paddingTop: spacing.md },
  topSpace: { flexGrow: 1, maxHeight: 56 },
  bottomSpace: { flexGrow: 2 },
  page: { width: "100%", maxWidth: 393, alignSelf: "center" },
  brandBar: {
    height: 38,
    justifyContent: "center",
    marginBottom: 28,
  },
  centeredBrandBar: {
    alignItems: "center",
    marginBottom: spacing.md,
  },
  logo: {
    width: 154,
    height: 30,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
  },
  brandMark: { width: 24, height: 24 },
  wordmark: { width: 100, height: 23 },
  header: { alignItems: "center", gap: spacing.xs, marginBottom: spacing.lg },
  compactHeader: { marginBottom: spacing.md },
  headingGroup: { alignSelf: "stretch", gap: 8, marginBottom: 24 },
  centeredHeadingGroup: { alignItems: "center", marginBottom: 0 },
  title: {
    fontSize: 27,
    lineHeight: 32,
    fontWeight: "700",
  },
  subtitle: {
    fontSize: 15,
    lineHeight: 22,
  },
  formBody: { width: "100%" },
  centeredText: { textAlign: "center" },
});
