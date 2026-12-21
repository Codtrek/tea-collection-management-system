import { useCallback, useState } from "react";
import { View } from "react-native";
import { useFocusEffect, useLocalSearchParams } from "expo-router";

import { EstatePage, estateStyles as ui } from "@/components/estate-owner/EstatePage";
import { AppText } from "@/components/ui";
import { getOwnedEstates, type OwnedEstate } from "@/app/services/api/estate-owner.api";

export default function EstateManagerDetails() {
  const { estateId } = useLocalSearchParams<{ estateId: string }>();
  const [estate, setEstate] = useState<OwnedEstate | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useFocusEffect(useCallback(() => {
    let active = true;
    setLoading(true);
    setError("");
    void getOwnedEstates().then((estates) => {
      if (!active) return;
      const selected = estates.find((item) => String(item.id) === estateId) ?? null;
      setEstate(selected);
      if (!selected) setError("This estate is unavailable.");
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : "Could not load manager details.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [estateId]));

  return (
    <EstatePage title="Manager details">
      {loading ? <AppText>Loading manager details...</AppText> : error ? (
        <AppText accessibilityRole="alert">{error}</AppText>
      ) : estate?.managerName ? (
        <View style={ui.card}>
          <DetailRow label="Name" value={estate.managerName} />
          <DetailRow label="Phone number" value={estate.managerPhone || "Not available"} />
          <DetailRow label="NIC" value={estate.managerNic || "Not available"} />
        </View>
      ) : (
        <AppText>No manager is assigned to this estate.</AppText>
      )}
    </EstatePage>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ paddingVertical: 10, gap: 4 }}>
      <AppText variant="caption" style={ui.muted}>{label}</AppText>
      <AppText variant="bodySmall" style={ui.bold}>{value}</AppText>
    </View>
  );
}
