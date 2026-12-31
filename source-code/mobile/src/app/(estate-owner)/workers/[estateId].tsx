import { useCallback, useRef, useState } from "react";
import { Alert, Keyboard, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useLocalSearchParams } from "expo-router";

import { EstateIcon, EstatePage, estateStyles as ui } from "@/components/estate-owner/EstatePage";
import { AppInput, AppText, Avatar } from "@/components/ui";
import { addEstateWorker, useSavedEstateWorkers, workerFormErrors } from "@/data/estateWorkers";
import { useLoadEstateWorkers, workerErrorMessage } from "@/hooks/useLoadEstateWorkers";
import { useEstateStore } from "@/store/estateStore";
import { colors } from "@/theme";
import { getOwnedEstates, type OwnedEstate } from "@/app/services/api/estate-owner.api";

export default function EstateWorkers() {
  const { estateId } = useLocalSearchParams<{ estateId: string }>();
  const localEstate = useEstateStore((state) => state.estates.find((item) => item.id === estateId));
  const [backendEstate, setBackendEstate] = useState<OwnedEstate | null>(null);
  const [estateLoading, setEstateLoading] = useState(true);
  useFocusEffect(useCallback(() => {
    let active = true;
    setEstateLoading(true);
    setBackendEstate(null);
    void getOwnedEstates().then((estates) => {
      if (active) setBackendEstate(estates.find((item) => String(item.id) === estateId) ?? null);
    }).catch(() => {
      if (active) setBackendEstate(null);
    }).finally(() => {
      if (active) setEstateLoading(false);
    });
    return () => { active = false; };
  }, [estateId]));
  const estate = localEstate ?? backendEstate;
  const workers = useSavedEstateWorkers(estateId);
  const workersLoad = useLoadEstateWorkers(estateId);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const search = query.trim().toLowerCase();
  const phoneSearch = /^[+\d ()-]+$/.test(search) ? search.replace(/\D/g, "") : "";
  const matches = workers?.filter((worker) =>
    worker.name.toLowerCase().includes(search) ||
    (phoneSearch !== "" && worker.contactNumber.replace(/\D/g, "").includes(phoneSearch))
  ) ?? [];

  function openAddWorker() {
    Keyboard.dismiss();
    setName("");
    setContact("");
    setError("");
    setAdding(true);
  }

  function closeAddWorker() {
    if (!submitting.current) setAdding(false);
  }

  async function saveWorker() {
    if (submitting.current) return;
    const invalid = workerFormErrors(name, contact);
    if (invalid.name || invalid.contact) {
      setError([invalid.name, invalid.contact].filter(Boolean).join("\n"));
      return;
    }
    submitting.current = true;
    setSaving(true);
    setError("");
    try {
      await addEstateWorker(estateId, name.trim(), contact.trim());
      setQuery("");
      setAdding(false);
    } catch (cause) {
      setError(workerErrorMessage(cause, "Could not add the worker."));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  function callWorker(number: string) {
    const dialNumber = number.replace(/[ ()-]/g, "");
    void Linking.openURL(`tel:${dialNumber}`).catch(() =>
      Alert.alert("Unable to call", "Calling is unavailable on this device.")
    );
  }

  return (
    <EstatePage title="Estate workers">
      {estateLoading && !estate ? <AppText>Loading estate...</AppText> : estate ? <>
        {/* <AppText variant="heading" style={ui.bold}>{estate.name}</AppText> */}
        <View style={ui.row}>
          <AppInput accessibilityLabel="Search workers" placeholder="Search by name or number"
            leftIcon="magnify" containerStyle={[ui.grow, styles.searchInput]} value={query} onChangeText={setQuery}
            autoCorrect={false} returnKeyType="search" />
          <Pressable accessibilityRole="button" accessibilityLabel="Add worker" style={styles.addButton} onPress={openAddWorker}>
            <Ionicons name="add" size={25} color={colors.text.inverse} />
          </Pressable>
        </View>
        {workers && <AppText variant="caption" style={ui.muted}>{matches.length} {matches.length === 1 ? "worker" : "workers"}</AppText>}
        {!!workersLoad.error && <>
          <AppText accessibilityRole="alert" variant="bodySmall" style={styles.error}>{workersLoad.error}</AppText>
          <Pressable accessibilityRole="button" style={[ui.action, ui.outline]} onPress={workersLoad.retry}>
            <AppText variant="bodySmall" style={ui.bold}>Retry</AppText>
          </Pressable>
        </>}
        {matches.length ? matches.map((worker) => (
          <View key={worker.id} style={[ui.card, ui.row]}>
            <Avatar name={worker.name} size={42} />
            <View style={ui.grow}>
              <AppText variant="bodySmall" style={ui.bold}>{worker.name}</AppText>
              <AppText variant="caption" style={ui.muted}>{worker.contactNumber}</AppText>
            </View>
            {!!worker.contactNumber && <Pressable accessibilityRole="button" accessibilityLabel={`Call ${worker.name}`}
              style={styles.callButton} onPress={() => callWorker(worker.contactNumber)}>
              <EstateIcon name="call-outline" size={20} />
            </Pressable>}
          </View>
        )) : !workers && workersLoad.loading ? (
          <AppText variant="bodySmall" style={ui.muted}>Loading workers…</AppText>
        ) : !workers && workersLoad.error ? null : (
          <View style={[ui.card, styles.empty]}>
            <EstateIcon name="people-outline" size={26} />
            <AppText variant="bodySmall" style={ui.muted}>{workers?.length ? "No workers match your search." : "No workers added yet."}</AppText>
          </View>
        )}

        {adding && (
          <Modal visible transparent animationType="fade" onRequestClose={closeAddWorker}>
            <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.backdrop}>
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalContent}>
                <View accessibilityViewIsModal style={[ui.card, styles.form]}>
                  <AppText variant="subHeading" style={ui.bold}>Add worker</AppText>
                  <AppInput label="Name" accessibilityLabel="Worker name" value={name} editable={!saving} onChangeText={setName} autoCapitalize="words" />
                  <AppInput label="Contact number" accessibilityLabel="Contact number" value={contact} editable={!saving} onChangeText={setContact} keyboardType="phone-pad" />
                  {!!error && <AppText accessibilityRole="alert" variant="bodySmall" style={styles.error}>{error}</AppText>}
                  <View style={ui.row}>
                    <Pressable accessibilityRole="button" disabled={saving} style={[ui.action, ui.outline, ui.grow]} onPress={closeAddWorker}>
                      <AppText variant="bodySmall" style={ui.bold}>Cancel</AppText>
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityState={{ disabled: saving, busy: saving }} disabled={saving} style={[ui.action, ui.grow]} onPress={saveWorker}>
                      <AppText variant="bodySmall" style={ui.white}>{saving ? "Saving…" : "Add worker"}</AppText>
                    </Pressable>
                  </View>
                </View>
              </ScrollView>
            </KeyboardAvoidingView>
          </Modal>
        )}
      </> : <AppText>Estate not found.</AppText>}
    </EstatePage>
  );
}

const styles = StyleSheet.create({
  searchInput: { marginBottom: 0 },
  addButton: { width: 56, alignSelf: "stretch", borderRadius: 14, backgroundColor: colors.brandDark, alignItems: "center", justifyContent: "center" },
  callButton: { width: 44, height: 44, borderRadius: 9, backgroundColor: colors.brandSurface, alignItems: "center", justifyContent: "center" },
  empty: { gap: 8, alignItems: "center", padding: 18 },
  backdrop: { flex: 1, backgroundColor: colors.overlay },
  modalContent: { flexGrow: 1, justifyContent: "center", padding: 20 },
  form: { width: "100%", maxWidth: 420, alignSelf: "center", padding: 18, gap: 12 },
  error: { color: colors.error },
});
