import { useCallback, useState } from "react";
import { Keyboard, Pressable, StyleSheet, View } from "react-native";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { format } from "date-fns";

import { EstateIcon, EstatePage, estateStyles as ui } from "@/components/estate-owner/EstatePage";
import { parsePluckingWeight } from "@/components/estate-owner/PluckingWeightDialog";
import { AppButton, AppCard, AppInput, AppText, Avatar, ButtonGroup, StatCard } from "@/components/ui";
import ConfirmationWarning from "@/components/ui/demo-teacollector-confirmationWarning";
import { colors } from "@/theme";
import { useEstateStore } from "@/store/estateStore";
import { getOwnedEstates, type OwnedEstate } from "@/app/services/api/estate-owner.api";

export default function PluckingRecords() {
  const { estateId } = useLocalSearchParams<{ estateId: string }>();
  const localEstate = useEstateStore((state) => state.estates.find((item) => item.id === estateId));
  const [backendEstate, setBackendEstate] = useState<OwnedEstate | null>(null);
  const [estateLoading, setEstateLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  useFocusEffect(useCallback(() => {
    let active = true;
    setEstateLoading(true);
    setLoadError("");
    void getOwnedEstates().then((estates) => {
      if (!active) return;
      const selected = estates.find((item) => String(item.id) === estateId) ?? null;
      setBackendEstate(selected);
      if (!selected && !localEstate) setLoadError("Estate not found.");
    }).catch((cause: unknown) => {
      if (active) setLoadError(cause instanceof Error ? cause.message : "Could not load this estate.");
    }).finally(() => {
      if (active) setEstateLoading(false);
    });
    return () => { active = false; };
  }, [estateId, localEstate]));
  const estate = localEstate ?? backendEstate;
  const records = useEstateStore((state) => state.pluckingByEstate[estateId]);
  const updateWeight = useEstateStore((state) => state.updatePluckingWeight);
  const [editingId, setEditingId] = useState<number>();
  const [draftWeight, setDraftWeight] = useState("");
  const [error, setError] = useState("");
  const [pendingWeight, setPendingWeight] = useState<number | null>(null);
  const editing = records?.find((record) => record.id === editingId);
  const total = records?.reduce((sum, record) => sum + record.weightKg, 0) ?? 0;

  function reviewChange() {
    const weight = parsePluckingWeight(draftWeight);
    if (weight === null) {
      setError("Enter a weight greater than zero.");
      return;
    }
    Keyboard.dismiss();
    if (weight === editing?.weightKg) {
      setEditingId(undefined);
      return;
    }
    setPendingWeight(weight);
  }

  return (
    <EstatePage title="Plucking records">
      {estateLoading && !estate ? <AppText>Loading estate...</AppText> : estate ? <>
        <StatCard title="Total plucked" subtitle={estate.name} value1={`${total.toLocaleString()} kg`}
          value2={`${records?.length ?? 0} ${records?.length === 1 ? "record" : "records"}`} />

        <AppCard>
          <AppText variant="bodySmall" style={ui.bold}>Records</AppText>
          {records?.length ? records.map((record, index) => (
            <View key={record.id} style={[styles.record, index > 0 && styles.divider]}>
              <View style={ui.row}>
                <Avatar name={record.workerName} size={36} />
                <View style={ui.grow}>
                  <AppText variant="bodySmall" style={ui.bold}>{record.workerName}</AppText>
                  <AppText variant="caption" style={ui.muted}>{format(record.recordedAt, "d MMM yyyy, h:mm a")}</AppText>
                </View>
                <AppText variant="bodySmall" style={ui.bold}>{record.weightKg.toLocaleString()} kg</AppText>
                <Pressable accessibilityRole="button" accessibilityLabel={`Edit ${record.workerName}'s weight`}
                  accessibilityState={{ expanded: editingId === record.id }} style={styles.editButton}
                  onPress={() => {
                    Keyboard.dismiss();
                    setEditingId(editingId === record.id ? undefined : record.id);
                    setDraftWeight(String(record.weightKg));
                    setError("");
                  }}>
                  <EstateIcon name={editingId === record.id ? "chevron-up-outline" : "pencil-outline"} size={18} />
                </Pressable>
              </View>
              {editingId === record.id && (
                <View style={styles.editor}>
                  <AppInput label="Weight (kg)" accessibilityLabel="Weight in kilograms" keyboardType="decimal-pad"
                    compact containerStyle={styles.input} value={draftWeight} error={error || undefined}
                    onChangeText={(value) => {
                      setDraftWeight(value);
                      setError("");
                    }} />
                  <ButtonGroup>
                    <AppButton title="Cancel" variant="secondary" width="half" onPress={() => {
                      Keyboard.dismiss();
                      setEditingId(undefined);
                    }} />
                    <AppButton title="Save" width="half" onPress={reviewChange} />
                  </ButtonGroup>
                </View>
              )}
            </View>
          )) : (
            <AppText variant="caption" style={ui.muted}>No plucking records have been added yet.</AppText>
          )}
        </AppCard>

        {editing && pendingWeight !== null && (
          <ConfirmationWarning
            visible
            title="Change this weight?"
            message={`${editing.workerName}'s record will change from ${editing.weightKg.toLocaleString()} kg to ${pendingWeight.toLocaleString()} kg.`}
            confirmLabel="Change weight"
            onCancel={() => setPendingWeight(null)}
            onConfirm={() => {
              updateWeight(estateId, editing.id, pendingWeight);
              setPendingWeight(null);
              setEditingId(undefined);
            }}
          />
        )}
      </> : <AppText accessibilityRole="alert">{loadError || "Estate not found."}</AppText>}
    </EstatePage>
  );
}

const styles = StyleSheet.create({
  record: { paddingVertical: 10 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border.light },
  editButton: { width: 44, height: 44, borderRadius: 8, backgroundColor: colors.brandSurface, alignItems: "center", justifyContent: "center" },
  editor: { marginTop: 10, gap: 12 },
  input: { marginBottom: 0 },
});
