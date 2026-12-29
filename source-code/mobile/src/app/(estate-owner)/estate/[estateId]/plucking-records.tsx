import { useCallback, useState } from "react";
import { Keyboard, Pressable, StyleSheet, View } from "react-native";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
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
  const deleteRecord = useEstateStore((state) => state.deletePluckingRecord);
  const [deletingId, setDeletingId] = useState<number>();
  const [editingId, setEditingId] = useState<number>();
  const [draftWeight, setDraftWeight] = useState("");
  const [error, setError] = useState("");
  const [pendingWeight, setPendingWeight] = useState<number | null>(null);
  const editing = records?.find((record) => record.id === editingId);
  const deleting = records?.find((record) => record.id === deletingId);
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
        <StatCard style={styles.summary} title="Total plucked" value1={`${total.toLocaleString()} kg`}>
          <View style={[ui.row, styles.summaryFooter]}>
            <EstateIcon name="leaf-outline" size={18} />
            <AppText variant="bodySmall" style={[ui.muted, ui.grow]}>{estate.name}</AppText>
            <AppText variant="bodySmall" style={ui.bold}>{records?.length ?? 0} {records?.length === 1 ? "record" : "records"}</AppText>
          </View>
        </StatCard>

        {records?.length ? (
          <View style={ui.section}>
            <View>
              <AppText variant="subHeading" style={ui.bold}>Records</AppText>
              <AppText variant="caption" style={ui.muted}>Tap a record to edit its weight.</AppText>
            </View>
            <AppCard style={styles.records}>
              {records.map((record, index) => {
                const isEditing = editingId === record.id;
                return (
                  <View key={record.id} style={[styles.record, index > 0 && styles.divider]}>
                    <View style={ui.row}>
                      <Pressable accessibilityRole="button" accessibilityHint="Opens the weight for editing"
                        accessibilityLabel={`${record.workerName}, ${record.weightKg.toLocaleString()} kilograms`}
                        accessibilityState={{ expanded: isEditing }}
                        style={({ pressed }) => [ui.row, ui.grow, styles.recordButton, pressed && styles.pressed]}
                        onPress={() => {
                          Keyboard.dismiss();
                          setEditingId(isEditing ? undefined : record.id);
                          setDraftWeight(String(record.weightKg));
                          setError("");
                        }}>
                        <Avatar name={record.workerName} size={40} />
                        <View style={ui.grow}>
                          <AppText variant="bodySmall" style={ui.bold}>{record.workerName}</AppText>
                          <AppText variant="caption" style={ui.muted}>{format(record.recordedAt, "d MMM yyyy, h:mm a")}</AppText>
                        </View>
                        <AppText variant="bodySmall" style={styles.weight}>{record.weightKg.toLocaleString()} kg</AppText>
                      </Pressable>
                      <Pressable accessibilityRole="button" accessibilityLabel={`Delete ${record.workerName}'s record`}
                        style={({ pressed }) => [styles.deleteButton, pressed && styles.pressed]}
                        onPress={() => {
                          Keyboard.dismiss();
                          setDeletingId(record.id);
                        }}>
                        <Ionicons name="trash-outline" size={18} color={colors.text.secondary} />
                      </Pressable>
                    </View>
                    {isEditing && (
                      <View style={styles.editor}>
                        <AppInput label="Weight (kg)" accessibilityLabel="Weight in kilograms" keyboardType="decimal-pad"
                          compact containerStyle={styles.input} value={draftWeight} error={error || undefined}
                          onChangeText={(value) => {
                            setDraftWeight(value);
                            setError("");
                          }} />
                        <ButtonGroup>
                          <AppButton title="Cancel" variant="secondary" width="half" style={styles.cancelButton} onPress={() => {
                            Keyboard.dismiss();
                            setEditingId(undefined);
                          }} />
                          <AppButton title="Save" width="half" style={styles.saveButton} labelStyle={ui.white} onPress={reviewChange} />
                        </ButtonGroup>
                      </View>
                    )}
                  </View>
                );
              })}
            </AppCard>
          </View>
        ) : (
          <View style={styles.empty}>
            <EstateIcon name="leaf-outline" size={32} />
            <AppText variant="bodySmall" style={ui.bold}>No plucking records yet</AppText>
            <AppText variant="caption" style={[ui.muted, styles.centered]}>Records appear here once you add a worker’s plucked weight.</AppText>
          </View>
        )}

        {editing && pendingWeight !== null && (
          <ConfirmationWarning
            visible
            title="Change this weight?"
            message={`${editing.workerName}'s record will change from ${editing.weightKg.toLocaleString()} kg to ${pendingWeight.toLocaleString()} kg.`}
            confirmLabel="Save"
            onCancel={() => setPendingWeight(null)}
            onConfirm={() => {
              updateWeight(estateId, editing.id, pendingWeight);
              setPendingWeight(null);
              setEditingId(undefined);
            }}
          />
        )}
        {deleting && (
          <ConfirmationWarning
            visible
            title="Delete this record?"
            message={`${deleting.workerName}'s record of ${deleting.weightKg.toLocaleString()} kg will be removed. This can't be undone.`}
            confirmLabel="Delete"
            onCancel={() => setDeletingId(undefined)}
            onConfirm={() => {
              deleteRecord(estateId, deleting.id);
              setDeletingId(undefined);
              if (editingId === deleting.id) setEditingId(undefined);
            }}
          />
        )}
      </> : <AppText accessibilityRole="alert">{loadError || "Estate not found."}</AppText>}
    </EstatePage>
  );
}

const styles = StyleSheet.create({
  summary: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.primary },
  records: {marginVertical: 0, paddingVertical: 4 },
  summaryFooter: { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderColor: colors.border.light },
  record: { paddingVertical: 12 },
  recordButton: { minHeight: 44, borderRadius: 9 },
  divider: { borderTopWidth: 1, borderColor: colors.border.light },
  weight: { color: colors.brandDark, fontWeight: "700" },
  deleteButton: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.backgroundGray, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.6 },
  editor: { marginTop: 12, padding: 12, gap: 12, borderRadius: 9, borderWidth: 1, borderColor: colors.brandBorder, backgroundColor: colors.brandSurface },
  input: { marginBottom: 0 },
  cancelButton: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.brandDark },
  saveButton: { backgroundColor: colors.brandDark },
  empty: { alignItems: "center", gap: 10, padding: 20, borderRadius: 20, borderWidth: 1, borderColor: colors.brandBorder, backgroundColor: colors.brandSurface },
  centered: { textAlign: "center" },
});
