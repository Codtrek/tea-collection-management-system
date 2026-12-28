import { useRef, useState } from "react";
import {
  FlatList,
  Image,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText, Screen } from "@/components/ui";
import EstateArtwork from "@/components/onboarding/EstateArtwork";
import CollectionArtwork from "@/components/onboarding/CollectionArtwork";
import ConnectedArtwork from "@/components/onboarding/ConnectedArtwork";
import wordmark from "@/assets/brand/wordmark/png/wordmarkGreen.png";
import GreenBrandMark from "@/components/onboarding/GreenBrandMark";
import { getOnboardingPalette } from "@/components/onboarding/onboardingTheme";
import { useTheme } from "@/hooks/use-theme";

const slides = [
  {
    id: "estate",
    title: "Manage Your Tea Estate Smarter",
    description: "Everything you need to manage your tea estate in one place.",
    Artwork: EstateArtwork,
  },
  {
    id: "collection",
    title: "Stay on Top of Every Collection",
    description: "Track daily plucking, monitor collections, and understand your estate performance.",
    Artwork: CollectionArtwork,
  },
  {
    id: "connected",
    title: "Everything Connected, Made Simple",
    description: "Request fertilizer, manage tea collections, and stay updated on every activity.",
    Artwork: ConnectedArtwork,
  },
];

export default function OnboardingScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { isDark } = useTheme();
  const palette = getOnboardingPalette(isDark);
  const [currentIndex, setCurrentIndex] = useState(0);
  const flatListRef = useRef<FlatList<(typeof slides)[number]>>(null);
  const contentWidth = Math.min(width, 393);

  const updateIndex = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    setCurrentIndex(Math.round(event.nativeEvent.contentOffset.x / contentWidth));
  };

  const finishOnboarding = () => router.replace("/auth/login");
  const advance = () => {
    if (currentIndex === slides.length - 1) {
      finishOnboarding();
      return;
    }
    flatListRef.current?.scrollToOffset({ offset: contentWidth * (currentIndex + 1), animated: true });
  };

  return (
    <Screen style={[styles.screen, { backgroundColor: palette.screenBackground }]}>
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} backgroundColor="transparent" translucent />
      <View style={[styles.app, { width: contentWidth, backgroundColor: palette.screenBackground }]}>
        <FlatList
          ref={flatListRef}
          data={slides}
          horizontal
          pagingEnabled
          bounces={false}
          showsHorizontalScrollIndicator={false}
          keyExtractor={(item) => item.id}
          getItemLayout={(_, index) => ({ length: contentWidth, offset: contentWidth * index, index })}
          onMomentumScrollEnd={updateIndex}
          // react-native-web never fires onMomentumScrollEnd, so follow onScroll there.
          onScroll={Platform.OS === "web" ? updateIndex : undefined}
          scrollEventThrottle={16}
          style={styles.carousel}
          renderItem={({ item }) => {
            const Artwork = item.Artwork;
            return (
              <View style={[styles.slide, { width: contentWidth }]}>
                <View collapsable={false} style={[styles.artwork, { backgroundColor: palette.artworkContainer }]}>
                  <Artwork isDark={isDark} />
                </View>
                <View style={styles.copy}>
                  <AppText style={[styles.title, { color: palette.title }]}>{item.title}</AppText>
                  <AppText style={[styles.description, { color: palette.description }]}>{item.description}</AppText>
                </View>
              </View>
            );
          }}
        />

        <View pointerEvents="box-none" style={[styles.brandOverlay, { top: insets.top + 12 }]}>
          <View style={styles.logo} accessibilityLabel="Harboost">
            <View style={styles.brandMark}><GreenBrandMark /></View>
            <Image source={wordmark} resizeMode="contain" tintColor={palette.wordmarkTint} style={styles.wordmark} />
          </View>
        </View>

        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 0) + 16 }]}>
          <View style={styles.pagination} accessibilityLabel={`Slide ${currentIndex + 1} of ${slides.length}`}>
            {slides.map((slide, index) => (
              <View
                key={slide.id}
                style={[
                  styles.dot,
                  { backgroundColor: palette.dot },
                  index === currentIndex && [styles.activeDot, { backgroundColor: palette.activeDot }],
                ]}
              />
            ))}
          </View>
          <Pressable
            onPress={advance}
            style={[styles.nextButton, { backgroundColor: palette.buttonBackground, shadowColor: palette.buttonShadow }]}
            accessibilityRole="button"
          >
            <AppText style={[styles.nextText, { color: palette.buttonText }]}>
              {currentIndex === slides.length - 1 ? `Get Started  ${"\u2192"}` : `Next  ${"\u2192"}`}
            </AppText>
          </Pressable>
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: 0, paddingVertical: 0, backgroundColor: "#F9FCF9" },
  app: { flex: 1, alignSelf: "center", width: "100%", backgroundColor: "#F9FCF9" },
  carousel: { flex: 1 },
  slide: { flex: 1, paddingHorizontal: 0 },
  artwork: { width: "100%", height: "62%", overflow: "hidden", borderBottomLeftRadius: 34, borderBottomRightRadius: 34, backgroundColor: "#DDF3E5" },
  copy: { paddingHorizontal: 24, paddingTop: 24 },
  title: { color: "#111C15", fontSize: 27, lineHeight: 32, fontWeight: "700", marginBottom: 12 },
  description: { color: "#66736A", fontSize: 16, lineHeight: 24 },
  footer: { minHeight: 116, flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 18, paddingHorizontal: 24, paddingBottom: 12 },
  pagination: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#D6E5DA" },
  activeDot: { width: 27, backgroundColor: "#4ACA80" },
  nextButton: { width: "100%", height: 52, paddingHorizontal: 18, borderRadius: 27, backgroundColor: "#4ACA80", alignItems: "center", justifyContent: "center", shadowColor: "#1B8B4C", shadowOpacity: 0.2, shadowRadius: 10, shadowOffset: { width: 0, height: 5 }, elevation: 4 },
  nextText: { color: "#102318", fontSize: 13, fontWeight: "700" },
  brandOverlay: { position: "absolute", left: 24, right: 24, height: 38, justifyContent: "center" },
  logo: { width: 154, height: 30, flexDirection: "row", gap: 9 },
  brandMark: { width: 24, height: 24 },
  wordmark: { width: 100, height: 23 },
});
