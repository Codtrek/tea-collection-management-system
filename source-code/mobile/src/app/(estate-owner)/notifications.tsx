import { Pressable, StyleSheet, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { EstatePage, estateStyles as ui } from "@/components/estate-owner/EstatePage";
import { AppText, OfflineBanner } from "@/components/ui";
import { colors } from "@/theme";
import {
  getNotifications,
  markNotificationRead,
  type OwnerNotification,
} from "@/app/services/api/memberships.api";
import { useOwnerData } from "@/hooks/useOwnerData";

const when = (iso: string) => {
  const date = new Date(iso);
  const time = date.toLocaleTimeString("en-LK", { hour: "numeric", minute: "2-digit" });
  return date.toDateString() === new Date().toDateString()
    ? `Today, ${time}`
    : `${date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${time}`;
};

/** "Factory updates": factories' decisions on the owner's estates, newest first. */
export default function FactoryUpdates() {
  const { data, savedAt, loading, offline, error, refresh, update } =
    useOwnerData("notifications", getNotifications);

  function open(item: OwnerNotification) {
    if (!item.read && data && !offline) {
      // marked read on the phone straight away; the server catches up (a failure only leaves it unread there)
      update(data.map((n) => (n.id === item.id ? { ...n, read: true } : n)));
      void markNotificationRead(item.id).catch(() => undefined);
    }
    if (item.estateId) {
      router.push({ pathname: "/(estate-owner)/estate/[estateId]", params: { estateId: String(item.estateId) } });
    }
  }

  return (
    <EstatePage title="Factory updates">
      {offline && <OfflineBanner savedAt={data ? savedAt : undefined} retrying={loading} onRetry={refresh} />}
      {!!error && <AppText accessibilityRole="alert" style={styles.error}>{error}</AppText>}
      {!data && loading && <AppText>Loading updates…</AppText>}
      {data && data.length === 0 && (
        <View style={styles.empty}>
          <Ionicons name="notifications-outline" size={26} color={colors.brandDark} />
          <AppText variant="bodySmall" style={ui.muted}>
            No updates yet. When a factory decides on one of your estates, it shows here.
          </AppText>
        </View>
      )}
      {data?.map((item) => (
        <Pressable
          key={item.id}
          accessibilityRole="button"
          accessibilityLabel={`${item.read ? "" : "Unread. "}${item.title}`}
          onPress={() => open(item)}
          style={({ pressed }) => [ui.card, styles.item, !item.read && styles.unread, pressed && styles.pressed]}
        >
          <View style={[styles.dot, item.read && styles.dotRead]} />
          <View style={ui.grow}>
            <AppText variant="bodySmall" style={ui.bold}>{item.title}</AppText>
            <AppText variant="caption" style={styles.body}>{item.body}</AppText>
            <AppText variant="caption" style={ui.muted}>{when(item.createdAt)}</AppText>
          </View>
          {item.estateId !== null && <Ionicons name="chevron-forward" size={17} color={colors.text.secondary} />}
        </Pressable>
      ))}
    </EstatePage>
  );
}

const styles = StyleSheet.create({
  item: { flexDirection: "row", alignItems: "flex-start", gap: 10, padding: 12 },
  unread: { borderColor: colors.brandBorder, backgroundColor: colors.brandSurface },
  pressed: { opacity: 0.8 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.brandDark, marginTop: 6 },
  dotRead: { backgroundColor: "transparent" },
  body: { color: colors.text.primary, marginVertical: 2 },
  empty: { alignItems: "center", gap: 8, paddingVertical: 32 },
  error: { color: colors.error },
});
