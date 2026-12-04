import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StatusBar,
  type StyleProp,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import wordmark from "@/assets/brand/wordmark/png/wordmarkGreen.png";
import { getAuthPalette } from "@/components/auth/authTheme";
import GreenBrandMark from "@/components/onboarding/GreenBrandMark";
import { AppText } from "@/components/ui";
import { useTheme } from "@/hooks/use-theme";
import { spacing } from "@/theme";

interface AuthScrollContextValue {
  scrollToTarget: (targetRef: RefObject<View | null>, topOffset?: number) => void;
}

const AuthScrollContext = createContext<AuthScrollContextValue>({
  scrollToTarget: () => {},
});

export function useAuthScroll() {
  return useContext(AuthScrollContext);
}

export function AuthScrollGroup({
  children,
  focusTrigger = 0,
  topOffset = 16,
  style,
}: {
  children: ReactNode;
  focusTrigger?: number;
  topOffset?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const ref = useRef<View>(null);
  const { scrollToTarget } = useAuthScroll();

  useEffect(() => {
    if (focusTrigger > 0) {
      scrollToTarget(ref, topOffset);
    }
  }, [focusTrigger, scrollToTarget, topOffset]);

  return (
    <View ref={ref} style={style}>
      {children}
    </View>
  );
}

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
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const scrollViewRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  const pendingScrollRef = useRef<{ targetRef: RefObject<View | null>; topOffset: number } | null>(null);
  const availableHeight = viewportHeight ?? height;
  const leftAligned = headerAlignment !== "center";
  const roomy = !leftAligned && !compact && availableHeight >= 720;

  const measureAndScroll = useCallback((targetRef: RefObject<View | null>, topOffset: number) => {
    const target = targetRef.current;
    const container = contentRef.current;
    if (!target || !container) return;

    target.measureLayout(
      container,
      (_x, y) => {
        scrollViewRef.current?.scrollTo({
          y: Math.max(0, y - topOffset),
          animated: true,
        });
      },
      () => {},
    );
  }, []);

  const scrollToTarget = useCallback(
    (targetRef: RefObject<View | null>, topOffset = 16) => {
      pendingScrollRef.current = { targetRef, topOffset };
      if (keyboardHeight > 0) {
        requestAnimationFrame(() => {
          measureAndScroll(targetRef, topOffset);
        });
      }
    },
    [keyboardHeight, measureAndScroll],
  );

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";

    const showSub = Keyboard.addListener(showEvent, (event) => {
      setKeyboardHeight(event.endCoordinates.height);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
      pendingScrollRef.current = null;
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (keyboardHeight <= 0 || !pendingScrollRef.current) return;
    const { targetRef, topOffset } = pendingScrollRef.current;
    const timer = setTimeout(() => {
      measureAndScroll(targetRef, topOffset);
    }, 60);
    return () => clearTimeout(timer);
  }, [keyboardHeight, measureAndScroll]);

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
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} backgroundColor="transparent" translucent />
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.fill}
      >
        <ScrollView
          ref={scrollViewRef}
          onLayout={({ nativeEvent }) => setViewportHeight(nativeEvent.layout.height)}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.scrollContent,
            leftAligned && styles.leftScrollContent,
            roomy && styles.roomyContent,
            compact && styles.compactContent,
            keyboardHeight > 0 && {
              paddingBottom: spacing.xl + (Platform.OS === "android" ? keyboardHeight : 0) + 48,
            },
          ]}
        >
          {roomy && <View style={styles.topSpace} />}
          <AuthScrollContext.Provider value={{ scrollToTarget }}>
            <View ref={contentRef} style={styles.page}>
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
          </AuthScrollContext.Provider>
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
