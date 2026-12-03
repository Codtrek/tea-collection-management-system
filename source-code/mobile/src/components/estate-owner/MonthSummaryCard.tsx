import { StyleSheet, View } from "react-native";

import AppText from "@/components/ui/AppText";
import { colors, spacing } from "@/theme";
import { formatKg, formatLKR } from "@/utils/format";
import type { MonthlySummary } from "@/types/estateOwner";

interface MonthSummaryCardProps {
  summary: MonthlySummary;
}

export default function MonthSummaryCard({ summary }: MonthSummaryCardProps) {
  return (
    <View style={styles.card}>
      <View style={styles.monthPill}>
        <AppText style={styles.eyebrow}>THIS MONTH · {summary.month.toUpperCase()}</AppText>
      </View>
      <View style={styles.metrics}>
        <View style={styles.metric}>
          <AppText variant="caption" style={styles.metricLabel}>Tea leaf weight</AppText>
          <AppText style={styles.metricValue} numberOfLines={1}>{formatKg(summary.totalWeightKg)}</AppText>
        </View>
        <View style={styles.divider} />
        <View style={styles.metric}>
          <AppText variant="caption" style={styles.metricLabel}>Balance</AppText>
          <AppText style={styles.metricValue} numberOfLines={1}>{formatLKR(summary.revenue)}</AppText>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.white,
    borderRadius: 24,
    padding: spacing.lg,
    marginTop: -34,
    marginBottom: spacing.md,
    zIndex: 2,
    shadowColor: "#173B26",
    shadowOpacity: 0.1,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 5,
  },
  monthPill: {
    alignSelf: "flex-start",
    backgroundColor: colors.brandSurface,
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  eyebrow: {
    color: colors.brandDark,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: "400",
    letterSpacing: 1,
  },
  metrics: {
    flexDirection: "row",
    alignItems: "stretch",
    marginTop: spacing.md,
  },
  metric: { flex: 1, justifyContent: "center" },
  metricLabel: { color: colors.text.secondary, marginBottom: 3 },
  metricValue: {
    color: colors.text.primary,
    fontSize: 23,
    lineHeight: 29,
    fontWeight: "400",
  },
  divider: {
    width: 1,
    backgroundColor: colors.border.light,
    marginHorizontal: spacing.md,
  },
});
