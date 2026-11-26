import { useCallback, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { AppText, GeneralHeader, OfflineBanner, Screen } from "@/components/ui";
import { MonthSummaryCard } from "@/components/estate-owner";
import { getSignedInOwnerName } from "../services/api/estate-owner.api";
import { monthlySummary, ownerName } from "@/data/estateOwnerHome";
import { useOwnerOverview } from "@/hooks/useOwnerOverview";
import { useOwnerData } from "@/hooks/useOwnerData";
import { getNotifications } from "../services/api/memberships.api";
import { colors, spacing } from "@/theme";

const quickActions = [
  { number: "01", label: "Request\nFertilizer", key: "fertilizer", icon: "leaf-outline" as const },
  { number: "02", label: "Add\nManager", key: "manager", icon: "person-add-outline" as const },
  { number: "03", label: "Add\nEstate", key: "estate", icon: "business-outline" as const },
];

export default function EstateOwnerHome() {
  const router = useRouter();
  const [signedInOwnerName, setSignedInOwnerName] = useState("");
  const overview = useOwnerOverview();
  const updates = useOwnerData("notifications", getNotifications);
  const estateCount = overview.data?.estates.length;
  // factories that have approved at least one of the owner's estates
  const factoryCount = overview.data
    ? new Set(overview.data.memberships.filter((link) => link.status === "approved").map((link) => link.factoryId)).size
    : undefined;
  const unread = updates.data?.filter((item) => !item.read).length ?? 0;

  useFocusEffect(useCallback(() => {
    let active = true;
    void getSignedInOwnerName()
      .then((name) => { if (active) setSignedInOwnerName(name); })
      .catch(() => { if (active) setSignedInOwnerName(""); });
    return () => { active = false; };
  }, []));

  const openQuickAction = (key: string) => {
    if (key === "manager") router.push("/(estate-owner)/employees");
    if (key === "estate") router.push("/(estate-owner)/add-estate");
  };

  return (
    <Screen style={styles.content} scroll>
      <View style={styles.headerBleed}>
        <GeneralHeader
          eyebrow="Welcome back,"
          title={signedInOwnerName || ownerName}
          notificationCount={unread}
          onNotificationPress={() => router.push("/(estate-owner)/notifications")}
        />
      </View>
      {overview.offline && (
        <View style={styles.banner}>
          <OfflineBanner savedAt={overview.data ? overview.savedAt : undefined} retrying={overview.loading} onRetry={() => { overview.refresh(); updates.refresh(); }} />
        </View>
      )}
      <MonthSummaryCard summary={monthlySummary} />

      <View style={styles.sectionHeading}>
        <AppText variant="subHeading" style={styles.sectionTitle}>Quick actions</AppText>
        <Pressable onPress={() => router.push("/(estate-owner)/estates")} hitSlop={8}>
          <AppText style={styles.seeAll}>See all</AppText>
        </Pressable>
      </View>

      <View style={styles.actionsRow}>
        {quickActions.map((action) => (
          <Pressable
            key={action.key}
            onPress={() => openQuickAction(action.key)}
            style={({ pressed }) => [styles.actionCard, pressed && styles.pressed]}
          >
            <View style={styles.actionTopRow}>
              <Ionicons name={action.icon} size={20} color={colors.brandDark} />
            </View>
            <AppText style={styles.actionLabel}>{action.label}</AppText>
          </Pressable>
        ))}
      </View>

      <View style={[styles.sectionHeading, styles.overviewHeading]}>
        <AppText variant="subHeading" style={styles.sectionTitle}>Estate overview</AppText>
      </View>
      <View style={styles.overviewCard}>
        <OverviewRow label="Total estates" value={estateCount === undefined ? "–" : String(estateCount)} onPress={() => router.push("/(estate-owner)/estates")} />
        <View style={styles.rowDivider} />
        <OverviewRow label="Total factories" value={factoryCount === undefined ? "–" : String(factoryCount)} onPress={() => router.push("/(estate-owner)/factories")} />
      </View>
      <View style={{ height: spacing.lg }} />
    </Screen>
  );
}

function OverviewRow({ label, value, onPress }: { label: string; value: string; onPress: () => void }) {
  return (
    <View style={styles.overviewRow}>
      <View>
        <AppText variant="caption" style={styles.overviewLabel}>{label}</AppText>
        <AppText style={styles.overviewValue}>{value}</AppText>
      </View>
      <Pressable onPress={onPress} style={styles.detailsButton}>
        <AppText style={styles.detailsText}>View details</AppText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingBottom: spacing.lg,
  },
  headerBleed: { marginHorizontal: -20, zIndex: 1 },
  banner: { marginTop: spacing.md },
  sectionHeading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  sectionTitle: { color: colors.text.primary },
  seeAll: { color: colors.brandDark, fontSize: 14, fontWeight: "400" },
  actionsRow: { flexDirection: "row", gap: 10 },
  actionCard: {
    flex: 1,
    minHeight: 104,
    padding: 13,
    justifyContent: "space-between",
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: colors.brandBorder,
    backgroundColor: colors.white,
  },
  actionTopRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  pressed: { opacity: 0.8, transform: [{ scale: 0.98 }] },
  actionNumber: { color: colors.brandDark, fontSize: 12, fontWeight: "400" },
  actionLabel: { color: colors.text.primary, fontSize: 14, lineHeight: 17, fontWeight: "400" },
  overviewHeading: { marginTop: spacing.lg, marginBottom: spacing.sm },
  overviewCard: {
    backgroundColor: colors.white,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "#E6EEE8",
    overflow: "hidden",
    shadowColor: "#173B26",
    shadowOpacity: 0.06,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 2,
  },
  overviewRow: {
    minHeight: 91,
    paddingHorizontal: 20,
    paddingVertical: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  overviewLabel: { color: colors.text.secondary, marginBottom: 4 },
  overviewValue: { color: colors.text.primary, fontSize: 23, lineHeight: 28, fontWeight: "400" },
  detailsButton: {
    minWidth: 108,
    height: 40,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.brandDark,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  detailsText: { color: colors.brandDark, fontSize: 13, fontWeight: "400" },
  rowDivider: { height: 1, backgroundColor: "#EDF1EE" },
});
