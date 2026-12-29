import { useCallback, useState } from "react";
import { Keyboard, Pressable, StyleSheet, View } from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { isToday } from "date-fns";

import { EstateIcon, EstatePage, estateStyles as ui } from "@/components/estate-owner/EstatePage";
import PluckingWeightDialog from "@/components/estate-owner/PluckingWeightDialog";
import { ActionButton, AppInput, AppText, Avatar } from "@/components/ui";
import { colors } from "@/theme";
import { getAttendanceSavedAt, getSavedEstateWorkers, useSavedEstateWorkers } from "@/data/estateWorkers";
import { useEstateStore } from "@/store/estateStore";
import { getOwnedEstates, type OwnedEstate } from "@/app/services/api/estate-owner.api";

export default function SelectPluckingWorker() {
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
  const addRecord = useEstateStore((state) => state.addPluckingRecord);
  const records = useEstateStore((state) => state.pluckingByEstate[estateId]);
  const recordCount = records?.length ?? 0;
  const workers = useSavedEstateWorkers(estateId);
  const [query, setQuery] = useState("");
  const [selectedWorkerId, setSelectedWorkerId] = useState<string>();
  const attendanceTime = getAttendanceSavedAt(estateId);
  const attendanceSavedToday = attendanceTime !== undefined && isToday(attendanceTime);
  const present = attendanceSavedToday ? (workers ?? []).filter((worker) => worker.present) : [];
  // One record per worker per day: anyone already recorded today drops off the list.
  const todayRecords = (records ?? []).filter((record) => isToday(record.recordedAt));
  const todayKg = todayRecords.reduce((total, record) => total + record.weightKg, 0);
  const recordedToday = new Set(todayRecords.map((record) => record.workerId));
  const remaining = present.filter((worker) => !recordedToday.has(worker.id));
  const doneCount = present.length - remaining.length;
  const search = query.trim().toLowerCase();
  const matches = remaining.filter((worker) => worker.name.toLowerCase().includes(search));
  const selected = remaining.find((worker) => worker.id === selectedWorkerId);

  const recordsButton = (
    <ActionButton icon="list-outline" title={recordCount ? `View plucking records (${recordCount})` : "View plucking records"}
      onPress={() => router.push({
        pathname: "/(estate-owner)/estate/[estateId]/plucking-records", params: { estateId },
      })} />
  );

  return (
    <EstatePage title="Add plucking record">
      {estateLoading && !estate ? <AppText>Loading estate...</AppText> : estate ? <>
        <AppText variant="bodySmall" style={ui.muted}>{estate.name}</AppText>
        {present.length ? <>
          <View style={styles.section}>
            <AppText variant="bodySmall" style={ui.bold}>Today’s progress</AppText>
            <View style={[ui.card, styles.progress]}>
              <View style={ui.row}>
                <AppText variant="bodySmall" style={[ui.bold, ui.grow]}>{doneCount} of {present.length} workers recorded</AppText>
                <AppText variant="bodySmall" style={ui.bold}>{todayKg.toLocaleString()} kg</AppText>
              </View>
              <View style={styles.track} accessibilityRole="progressbar" accessibilityLabel="Workers recorded today"
                accessibilityValue={{ min: 0, max: present.length, now: doneCount }}>
                <View style={[styles.fill, { width: `${(doneCount / present.length) * 100}%` }]} />
              </View>
            </View>
            {recordsButton}
          </View>
          {remaining.length ? (
            <View style={styles.section}>
              <View>
                <AppText variant="bodySmall" style={ui.bold}>Select a worker</AppText>
                <AppText variant="caption" style={ui.muted}>Tap a worker to enter their plucked weight.</AppText>
              </View>
              <AppInput accessibilityLabel="Search workers" placeholder="Search by name" leftIcon="magnify"
                compact style={styles.searchText} containerStyle={styles.search}
                value={query} onChangeText={setQuery} autoCorrect={false} returnKeyType="search" />
              {matches.length ? matches.map((worker) => (
                <Pressable key={worker.id} accessibilityRole="button" style={({ pressed }) => [ui.card, ui.row, pressed && styles.pressed]}
                  onPress={() => {
                    Keyboard.dismiss();
                    setSelectedWorkerId(worker.id);
                  }}>
                  <Avatar name={worker.name} size={42} />
                  <View style={ui.grow}>
                    <AppText variant="bodySmall" style={ui.bold}>{worker.name}</AppText>
                    <AppText variant="caption" style={ui.muted}>{worker.role || "Estate worker"}</AppText>
                  </View>
                  <EstateIcon name="chevron-forward" size={18} />
                </Pressable>
              )) : (
                <AppText variant="bodySmall" style={ui.muted}>No remaining workers match your search.</AppText>
              )}
            </View>
          ) : (
            <View style={[ui.card, styles.empty]}>
              <EstateIcon name="checkmark-circle-outline" size={28} />
              <AppText variant="bodySmall" style={ui.bold}>All records added</AppText>
              <AppText variant="caption" style={ui.muted}>Every worker marked present today has a plucking record.</AppText>
            </View>
          )}
        </> : <>
          <View style={[ui.card, styles.empty]}>
            <EstateIcon name="people-outline" size={28} />
            <AppText variant="bodySmall" style={ui.bold}>{attendanceSavedToday ? "No workers marked present" : "Attendance required"}</AppText>
            <AppText variant="caption" style={ui.muted}>Mark and save today’s attendance before adding a plucking record.</AppText>
            <Pressable accessibilityRole="button" style={[ui.action, ui.outline]} onPress={() => router.push({
              pathname: "/(estate-owner)/estate/[estateId]/attendance", params: { estateId },
            })}>
              <AppText variant="bodySmall" style={ui.bold}>{attendanceSavedToday ? "Update attendance" : "Mark attendance"}</AppText>
            </Pressable>
          </View>
          {recordsButton}
        </>}
        {selected && <PluckingWeightDialog key={selected.id} workerName={selected.name} onClose={() => setSelectedWorkerId(undefined)}
          onConfirm={(weightKg) => {
            const savedAt = getAttendanceSavedAt(estateId);
            const worker = getSavedEstateWorkers(estateId)?.find((item) => item.id === selected.id && item.present);
            if (savedAt === undefined || !isToday(savedAt) || !worker) {
              setSelectedWorkerId(undefined);
              return;
            }

            addRecord(estateId, { workerId: worker.id, workerName: worker.name, weightKg, recordedAt: Date.now() });
            setSelectedWorkerId(undefined);
            setQuery("");
          }} />}
      </> : <AppText accessibilityRole="alert">{loadError || "Estate not found."}</AppText>}
    </EstatePage>
  );
}

const styles = StyleSheet.create({
  section: { gap: 10, marginBottom: 8 },
  progress: { gap: 10 },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.brandSurface, overflow: "hidden" },
  fill: { height: "100%", borderRadius: 4, backgroundColor: colors.brandDark },
  search: { marginBottom: 0 },
  searchText: { fontSize: 14, lineHeight: 20 },
  empty: { gap: 10, padding: 16 },
  pressed: { backgroundColor: colors.brandSurface },
});
