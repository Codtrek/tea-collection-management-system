import { useCallback, useRef, useState } from "react";
import { FlatList, Platform, ScrollView, StyleSheet, useWindowDimensions, View, type ViewToken } from "react-native";
import { useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";

import AppButton from "@/components/ui/AppButton";
import AppText from "@/components/ui/AppText";
import { useTheme } from "@/hooks/use-theme";
import { colors, spacing } from "@/theme";

const slides = [
  {
    id: "1",
    title: "Growing Tea, Smarter Together Every Day",
    description: "Digitize tea collection, and manage estate operations with confidence.",
  },
  {
    id: "2",
    title: "Connecting Every Step of Tea Collection",
    description: "One connected platform for seamless communication and operations.",
  },
  {
    id: "3",
    title: "Empowering Every Step, Enabling Growth",
    description: "Simplify daily operations and build a more productive tea industry.",
  },
];

const viewabilityConfig = { viewAreaCoveragePercentThreshold: 50 };

export default function OnboardingScreen() {
  const router = useRouter();
  const { colors: theme } = useTheme();
  const { width } = useWindowDimensions();
  const [currentIndex, setCurrentIndex] = useState(0);
  const [containerWidth, setContainerWidth] = useState(0);
  const slideWidth = containerWidth || Math.max(1, width - spacing.lg * 2);
  const flatListRef = useRef<FlatList<(typeof slides)[number]>>(null);
  const isLastSlide = currentIndex === slides.length - 1;

  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const index = viewableItems[0]?.index;
    if (index != null) setCurrentIndex(index);
  }, []);

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: theme.background }]}>
      <View
        style={styles.content}
        onLayout={(event) => setContainerWidth(event.nativeEvent.layout.width)}
      >
        <FlatList
          ref={flatListRef}
          data={slides}
          horizontal
          pagingEnabled
          style={styles.carousel}
          showsHorizontalScrollIndicator={false}
          keyExtractor={(item) => item.id}
          getItemLayout={(_, index) => ({
            length: slideWidth,
            offset: slideWidth * index,
            index,
          })}
          renderItem={({ item }) => (
            <ScrollView style={{ width: slideWidth }} contentContainerStyle={styles.slide}>
              <AppText variant="heading" accessibilityRole="header" style={{ color: theme.textPrimary }}>
                {item.title}
              </AppText>
              <AppText style={{ color: theme.textSecondary }}>{item.description}</AppText>
            </ScrollView>
          )}
          onViewableItemsChanged={onViewableItemsChanged}
          viewabilityConfig={viewabilityConfig}
        />

        <View
          accessible
          accessibilityLabel={`Page ${currentIndex + 1} of ${slides.length}`}
          style={styles.pagination}
        >
          {slides.map((slide, index) => (
            <View
              key={slide.id}
              style={[
                styles.dot,
                { backgroundColor: currentIndex === index ? theme.primary : theme.textMuted },
              ]}
            />
          ))}
        </View>

        <AppButton
          title={isLastSlide ? "Get Started" : "Next"}
          labelStyle={styles.buttonLabel}
          onPress={() => {
            if (isLastSlide) {
              router.push("/auth/login");
            } else {
              flatListRef.current?.scrollToOffset({
                offset: slideWidth * (currentIndex + 1),
                animated: true,
              });
            }
          }}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    paddingHorizontal: spacing.lg,
  },
  content: {
    flex: 1,
    width: "100%",
    maxWidth: Platform.OS === "web" ? 393 - spacing.lg * 2 : undefined,
    alignSelf: "center",
    paddingVertical: spacing.lg,
    gap: spacing.md,
  },
  carousel: {
    flex: 1,
  },
  slide: {
    flexGrow: 1,
    gap: spacing.lg,
    justifyContent: "center",
    paddingVertical: spacing.md,
  },
  pagination: {
    flexDirection: "row",
    justifyContent: "center",
    gap: spacing.sm,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  buttonLabel: {
    color: colors.text.primary,
    fontWeight: "600",
  },
});
