import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

import AppText from "@/components/ui/AppText";
import { colors, spacing } from "@/theme";

interface OfflineBannerProps {
  /** When the copy on screen came from the server (ms since epoch); undefined = nothing saved. */
  savedAt?: number;
  retrying?: boolean;
  onRetry: () => void;
}

function formatSavedAt(savedAt: number): string {
  const saved = new Date(savedAt);
  const time = saved.toLocaleTimeString("en-LK", { hour: "numeric", minute: "2-digit" });
  return saved.toDateString() === new Date().toDateString()
    ? time
    : `${saved.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${time}`;
}

/** "No connection. Showing status from 10:42 · Retry" */
export default function OfflineBanner({ savedAt, retrying, onRetry }: OfflineBannerProps) {
  return (
    <View style={styles.banner} accessibilityRole="alert" accessibilityLiveRegion="polite">
      <Ionicons name="cloud-offline-outline" size={18} color={colors.warning} />
      <AppText variant="caption" style={styles.text}>
        {savedAt
          ? `No connection. Showing status from ${formatSavedAt(savedAt)}.`
          : "No connection. Nothing saved on this phone yet."}
      </AppText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Retry"
        disabled={retrying}
        hitSlop={8}
        onPress={onRetry}
      >
        <AppText variant="caption" style={styles.retry}>
          {retrying ? "Retrying…" : "Retry"}
        </AppText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: 10,
    backgroundColor: colors.warningBackground,
  },
  text: { flex: 1, color: colors.text.primary },
  retry: { color: colors.brandDark, fontWeight: "700" },
});
