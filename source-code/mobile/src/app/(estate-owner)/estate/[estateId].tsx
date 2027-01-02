import { useState } from "react";
import { Alert, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { isToday } from "date-fns";

import { EstateIcon, EstatePage, estateStyles as ui } from "@/components/estate-owner/EstatePage";
import { StatusPill } from "@/components/estate-owner";
import { CollectionRequestDetailsModal } from "@/components/collection-request/CollectionRequestDetailsModal";
import { AppButton, AppInput, AppText, Avatar, OfflineBanner } from "@/components/ui";
import { colors } from "@/theme";
import { getAttendanceSavedAt, useSavedEstateWorkers } from "@/data/estateWorkers";
import { useLoadEstateWorkers } from "@/hooks/useLoadEstateWorkers";
import { useEstateStore } from "@/store/estateStore";
import { useOwnerOverview } from "@/hooks/useOwnerOverview";
import type { OwnerCollectionRequest } from "@/app/services/api/collection-request.api";
import { MEMBERSHIP_PILLS, approvedFactories, latestLinks, membershipLines } from "@/utils/membershipStatus";
import { visibleCollectionRequests } from "@/utils/collectionRequestList";

const formatTime = (time: number) => new Date(time).toLocaleTimeString("en-LK", { hour: "numeric", minute: "2-digit" });

const REQUEST_PILLS: Record<OwnerCollectionRequest["status"], { label: string; tone: "warning" | "success" | "neutral" | "primary" }> = {
  open: { label: "Waiting", tone: "warning" },
  accepted: { label: "Accepted", tone: "primary" },
  collected: { label: "Collected", tone: "success" },
  delivered: { label: "Delivered", tone: "success" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

export default function EstateDetails() {
  const { estateId } = useLocalSearchParams<{ estateId: string }>();
  const localEstate = useEstateStore((state) => state.estates.find((profile) => profile.id === estateId));
  const overview = useOwnerOverview();
  const ownedEstate = overview.data?.estates.find((item) => String(item.id) === estateId) ?? null;
  const estateLoading = overview.loading;
  const estateLoadError = overview.error || (overview.data && !ownedEstate ? "This estate is unavailable." : "");
  const links = overview.data ? latestLinks(overview.data.memberships, Number(estateId)) : [];
  const collectors = overview.data ? approvedFactories(overview.data.memberships, Number(estateId)) : [];
  const allRequests = (overview.data?.requests ?? []).filter((request) => String(request.estateId) === estateId);
  // Use database-backed name/location; the local store supplies extra fields not returned by this API yet.
  const estate = ownedEstate ? {
    ...(localEstate ?? {
      id: String(ownedEstate.id), imageSrc: "", areaAcres: Number(ownedEstate.areaAcres ?? 0), grade: "Not graded" as const,
      managerName: "Estate manager", managerPhone: "", workersActive: 0,
      workersTotal: 0, workers: [], weeklyPluckedWeightsKg: [], recentActivities: [],
    }),
    id: String(ownedEstate.id), name: ownedEstate.name, location: ownedEstate.location,
    managerName: ownedEstate.managerName || "No manager assigned",
  } : null;
  const records = useEstateStore((state) => state.pluckingByEstate[estateId]);
  const updateEstate = useEstateStore((state) => state.updateEstate);
  const workers = useSavedEstateWorkers(estate?.id);
  useLoadEstateWorkers(estateId);
  const [form, setForm] = useState<"edit" | null>(null);
  const [selectedRequest, setSelectedRequest] = useState<OwnerCollectionRequest | null>(null);
  const [expandedRequestsEstateId, setExpandedRequestsEstateId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const requestsExpanded = expandedRequestsEstateId === estateId;
  const requests = visibleCollectionRequests(allRequests, requestsExpanded);

  const offlineBanner = overview.offline && (
    <OfflineBanner savedAt={overview.data ? overview.savedAt : undefined} retrying={overview.loading} onRetry={overview.refresh} />
  );

  if (!estate && estateLoading) {
    return <EstatePage title="Estate details">{offlineBanner}<AppText>Loading estate…</AppText></EstatePage>;
  }

  if (!estate) {
    return <EstatePage title="Estate details">{offlineBanner}<AppText accessibilityRole="alert">{estateLoadError || "Estate not found."}</AppText></EstatePage>;
  }

  const presentWorkers = workers?.filter((worker) => worker.present) ?? [];
  const presentCount = presentWorkers.length;
  const attendanceTime = getAttendanceSavedAt(estate.id);
  const latestRecord = records?.[0];
  const todayRecords = records?.filter((record) => isToday(record.recordedAt)) ?? [];
  const awaiting = records?.reduce((total, record) => total + record.weightKg, 0) ?? 0;
  const attendanceSavedToday = attendanceTime !== undefined && isToday(attendanceTime);
  // One entry for the day, shown once every worker marked present has a plucking record.
  const pluckingComplete = attendanceSavedToday && presentCount > 0
    && presentWorkers.every((worker) => todayRecords.some((record) => record.workerId === worker.id));
  const todayKg = todayRecords.reduce((total, record) => total + record.weightKg, 0);
  const todayActivities = [
    ...(pluckingComplete ? [{
      title: "Plucking recorded",
      detail: `${todayKg.toLocaleString()} kg from ${todayRecords.length} ${todayRecords.length === 1 ? "worker" : "workers"}`,
      time: Math.max(...todayRecords.map((record) => record.recordedAt)),
      icon: "leaf-outline" as const,
    }] : []),
    ...(attendanceSavedToday ? [{
      title: "Worker attendance updated",
      detail: `${presentCount} workers marked present`,
      time: attendanceTime,
      icon: "people-outline" as const,
    }] : []),
  ].sort((a, b) => b.time - a.time);

  function openForm(next: "edit") {
    if (!estate) return;
    setName(estate.name);
    setLocation(estate.location);
    setAmount(String(estate.areaAcres));
    setError("");
    setForm(next);
  }

  function saveForm() {
    if (!estate || !form) return;
    const trimmedName = name.trim();
    const address = location.trim();
    if (!trimmedName || !address) {
      setError("Enter a name and address.");
      return;
    }
    const value = Number(amount.replace(",", "."));
    if (!Number.isFinite(value) || value <= 0) {
      setError("Enter an area greater than zero.");
      return;
    }
    updateEstate(estate.id, { name: trimmedName, location: address, areaAcres: value });
    setForm(null);
  }

  return (
    <EstatePage title="Estate details" onEdit={() => openForm("edit")}>
      {offlineBanner}
      <View style={styles.identity}>
        <Image
          source={estate.imageSrc || require("@/assets/images/estate1.jpg")}
          placeholder={require("@/assets/images/estate1.jpg")}
          contentFit="cover"
          placeholderContentFit="cover"
          style={styles.hero}
        />
        <AppText variant="subHeading" style={ui.bold}>{estate.name}</AppText>
        <View style={ui.row}>
          <EstateIcon name="location-outline" size={16} />
          <AppText variant="bodySmall" style={[ui.muted, ui.grow]}>{estate.location}</AppText>
        </View>
        <View style={ui.row}>
          <EstateIcon name="scan-outline" size={16} />
          <AppText variant="bodySmall">{estate.areaAcres} acres</AppText>
          <View style={styles.divider} />
          <EstateIcon name="leaf-outline" size={17} />
          {/* <AppText variant="bodySmall">{estate.grade === "Not graded" ? estate.grade : `${estate.grade} grade`}</AppText> */}
        </View>
      </View>

      <View style={ui.section} accessibilityLabel="Factories">
        <AppText variant="subHeading" style={ui.bold}>Factories</AppText>
        {links.length === 0 && (
          <AppText variant="bodySmall" style={ui.muted}>Not linked yet. Ask a factory to take this estate before requesting collection.</AppText>
        )}
        {links.map((link) => (
          <View key={link.id} style={[ui.card, styles.link]}>
            <View style={ui.row}>
              <AppText variant="bodySmall" style={[ui.bold, ui.grow]}>{link.factoryName}</AppText>
              <StatusPill label={MEMBERSHIP_PILLS[link.status].label} tone={MEMBERSHIP_PILLS[link.status].tone} />
            </View>
            {membershipLines(link).map((line) => (
              <AppText key={line} variant="caption" style={ui.muted}>{line}</AppText>
            ))}
          </View>
        ))}
        <Pressable accessibilityRole="button" style={[ui.action, ui.outline]} onPress={() => router.push({
          pathname: "/(estate-owner)/factories", params: { estateId: estate.id },
        })}>
          <EstateIcon name="business-outline" size={19} />
          <AppText variant="bodySmall">Request to join a factory</AppText>
        </Pressable>
      </View>

      <View style={ui.section}>
        <AppText variant="subHeading" style={ui.bold}>Estate information</AppText>
        <View style={[ui.card, ui.row]}>
          <Pressable accessibilityRole="button" accessibilityLabel="View estate manager details" style={[ui.row, ui.grow]} onPress={() => router.push({
            pathname: "/(estate-owner)/estate/[estateId]/manager-details", params: { estateId: estate.id },
          })}>
            <Avatar name={estate.managerName} size={42} />
            <View style={ui.grow}>
              <AppText variant="caption" style={ui.muted}>Estate manager</AppText>
              <AppText variant="bodySmall" style={ui.bold}>{estate.managerName}</AppText>
            </View>
          </Pressable>
          {ownedEstate?.managerPhone && <Pressable accessibilityRole="button" accessibilityLabel={`Call ${estate.managerName}`} style={styles.call}
            onPress={() => Linking.openURL(`tel:${ownedEstate.managerPhone}`).catch(() => Alert.alert("Unable to call", "Calling is unavailable on this device."))}>
            <EstateIcon name="call-outline" size={18} />
          </Pressable>}
        </View>
        <Pressable accessibilityRole="button" style={[ui.card, ui.row]} onPress={() => router.push({
          pathname: "/(estate-owner)/workers/[estateId]", params: { estateId: String(estate.id) },
        })}>
          <EstateIcon name="people-outline" size={26} />
          <View style={ui.grow}>
            <AppText variant="bodySmall" style={ui.bold}>Estate workers</AppText>
            <AppText variant="caption" style={ui.muted}>{workers ? `${workers.length} ${workers.length === 1 ? "worker" : "workers"}` : "View and add workers"}</AppText>
          </View>
          <Ionicons name="chevron-forward" size={17} color={colors.text.secondary} />
        </Pressable>
        <Pressable accessibilityRole="button" style={[ui.card, ui.row]} onPress={() => router.push({
          pathname: "/(estate-owner)/estate/[estateId]/attendance", params: { estateId: String(estate.id) },
        })}>
          <EstateIcon name="calendar-outline" size={26} />
          <View style={ui.grow}>
            <AppText variant="bodySmall" style={ui.bold}>Worker attendance</AppText>
            <AppText variant="caption" style={ui.muted}>{attendanceTime && isToday(attendanceTime) ? `${presentCount} marked present today` : "Mark today’s attendance"}</AppText>
          </View>
          <Ionicons name="chevron-forward" size={17} color={colors.text.secondary} />
        </Pressable>
      </View>

      <View style={ui.section}>
        <AppText variant="subHeading" style={ui.bold}>Tea plucking</AppText>
        <Pressable accessibilityRole="button" accessibilityLabel={`View plucking records, ${awaiting.toLocaleString()} kilograms awaiting collection`}
          style={({ pressed }) => [ui.row, styles.awaiting, pressed && styles.pressed]} onPress={() => router.push({
            pathname: "/(estate-owner)/estate/[estateId]/plucking-records", params: { estateId: String(estate.id) },
          })}>
          <View style={ui.grow}>
            <AppText variant="bodySmall" style={ui.muted}>Awaiting collection</AppText>
            <AppText variant="heading" style={ui.bold}>{awaiting.toLocaleString()} kg</AppText>
            <AppText variant="caption" style={ui.muted}>Plucked tea leaves not yet collected</AppText>
            <AppText variant="caption" style={styles.recordsLink}>View plucking records</AppText>
          </View>
          <EstateIcon name="leaf-outline" size={36} />
          <EstateIcon name="chevron-forward" size={17} />
        </Pressable>
        <Pressable accessibilityRole="button" style={ui.action} onPress={() => router.push({
          pathname: "/(estate-owner)/estate/[estateId]/add-plucking-record", params: { estateId: estate.id },
        })}>
          <Ionicons name="add" size={20} color={colors.white} />
          <AppText variant="bodySmall" style={ui.white}>Add plucking record</AppText>
        </Pressable>
        {collectors.length > 0 ? (
          <>
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: overview.offline }} disabled={overview.offline}
              style={[ui.action, ui.outline, overview.offline && styles.disabled]} onPress={() => router.push({
                pathname: "/(shared)/collectionRequest", params: { estateId: estate.id },
              })}>
              <EstateIcon name="car-outline" size={19} />
              <AppText variant="bodySmall">Request collection</AppText>
            </Pressable>
            {overview.offline && <AppText variant="caption" style={ui.muted}>Requesting collection needs a connection.</AppText>}
          </>
        ) : (
          <AppText variant="caption" style={ui.muted}>You can request collection once a factory approves this estate.</AppText>
        )}
        <View style={ui.row}>
          <EstateIcon name="time-outline" size={15} />
          <AppText variant="caption" style={ui.muted}>
            {latestRecord ? `Last recorded ${isToday(latestRecord.recordedAt) ? "today" : new Date(latestRecord.recordedAt).toLocaleDateString("en-GB")} at ${formatTime(latestRecord.recordedAt)}` : "No plucking records added yet"}
          </AppText>
        </View>
      </View>

      {requests.length > 0 && (
        <View style={ui.section} accessibilityLabel="Collection requests">
          <AppText variant="subHeading" style={ui.bold}>Collection requests</AppText>
          {requests.map((request) => (
            <Pressable
              key={request.id}
              accessibilityRole="button"
              accessibilityLabel={`Collection request from ${request.factory?.name ?? "Factory"}`}
              accessibilityHint="Opens collection request details"
              onPress={() => setSelectedRequest(request)}
              style={({ pressed }) => [[ui.card, ui.row], pressed && styles.pressed]}
            >
              <EstateIcon name="car-outline" size={22} />
              <View style={ui.grow}>
                <AppText variant="bodySmall" style={ui.bold}>{request.factory?.name ?? "Factory"}</AppText>
                <AppText variant="caption" style={ui.muted}>
                  {[request.teaWeightKg && `${Number(request.teaWeightKg).toLocaleString()} kg`, new Date(request.createdAt).toLocaleDateString("en-GB")].filter(Boolean).join(" · ")}
                </AppText>
              </View>
              <StatusPill label={REQUEST_PILLS[request.status].label} tone={REQUEST_PILLS[request.status].tone} />
            </Pressable>
          ))}
          {allRequests.length > 3 && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="View All Collection Requests"
              accessibilityState={{ expanded: requestsExpanded }}
              onPress={() => setExpandedRequestsEstateId(requestsExpanded ? null : estateId)}
              style={({ pressed }) => [[ui.row, styles.viewAllRequests], pressed && styles.pressed]}
            >
              <AppText variant="bodySmall" style={styles.recordsLink}>View All Collection Requests</AppText>
              <Ionicons
                name={requestsExpanded ? "chevron-up" : "chevron-down"}
                size={17}
                color={colors.brandDark}
              />
            </Pressable>
          )}
        </View>
      )}

      <Pressable accessibilityRole="button" style={[ui.card, ui.row]} onPress={() => router.push({
        pathname: "/(estate-owner)/estate/[estateId]/performance", params: { estateId: String(estate.id) },
      })}>
        <EstateIcon name="stats-chart-outline" size={25} />
        <View style={ui.grow}>
          <AppText variant="bodySmall" style={ui.bold}>Estate performance</AppText>
          <AppText variant="caption" style={ui.muted}>Plucking, revenue and worker insights</AppText>
        </View>
        <Ionicons name="chevron-forward" size={17} color={colors.text.secondary} />
      </Pressable>

      <View style={ui.section}>
        <AppText variant="subHeading" style={ui.bold}>Today’s activities</AppText>
        {todayActivities.length === 0 && <AppText variant="bodySmall" style={ui.muted}>No activities recorded today.</AppText>}
        {todayActivities.map((activity, index) => (
          <View style={[ui.row, styles.activity]} key={`${activity.time}-${index}`}>
            <View style={styles.activityIcon}><EstateIcon name={activity.icon} size={19} /></View>
            <View style={ui.grow}>
              <AppText variant="bodySmall" style={ui.bold}>{activity.title}</AppText>
              <AppText variant="caption" style={ui.muted}>{activity.detail}</AppText>
            </View>
            <AppText variant="caption" style={ui.muted}>{formatTime(activity.time)}</AppText>
          </View>
        ))}
      </View>

      <Modal visible={form !== null} transparent animationType="fade" onRequestClose={() => setForm(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.modal}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.modalContent}>
            <View style={[ui.card, styles.form]}>
              <AppText variant="subHeading" style={ui.bold}>Edit estate</AppText>
              <AppInput label="Estate name" value={name} onChangeText={setName} />
              <AppInput label="Address" value={location} onChangeText={setLocation} />
              <AppInput label="Area (acres)" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
              {!!error && <AppText accessibilityRole="alert" variant="bodySmall" style={styles.error}>{error}</AppText>}
              <AppButton title="Save" onPress={saveForm} />
              <AppButton title="Cancel" onPress={() => setForm(null)} variant="secondary" />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
      {selectedRequest && (
        <CollectionRequestDetailsModal
          request={selectedRequest}
          onUpdated={(updated) => {
            if (overview.data) {
              overview.update({
                ...overview.data,
                requests: overview.data.requests.map((request) =>
                  request.id === updated.id ? updated : request,
                ),
              });
            }
            setSelectedRequest(updated);
          }}
          onClose={() => setSelectedRequest(null)}
        />
      )}
    </EstatePage>
  );
}

const styles = StyleSheet.create({
  identity: { gap: 5 },
  hero: { width: "100%", height: 128, borderRadius: 8, backgroundColor: colors.brandSurface },
  divider: { width: 1, height: 16, backgroundColor: colors.border.light, marginHorizontal: 6 },
  link: { gap: 4 },
  disabled: { opacity: 0.5 },
  call: { backgroundColor: colors.brandSurface, width: 44, height: 44, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  awaiting: { backgroundColor: colors.brandSurface, borderRadius: 9, padding: 13 },
  pressed: { opacity: 0.75 },
  recordsLink: { color: colors.brandDark, fontWeight: "700", marginTop: 6 },
  viewAllRequests: { alignSelf: "flex-start" },
  activity: { paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border.light },
  activityIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.brandSurface, alignItems: "center", justifyContent: "center" },
  modal: { flex: 1, backgroundColor: colors.overlay },
  modalContent: { flexGrow: 1, justifyContent: "center", padding: 20 },
  form: { gap: 12, padding: 18, width: "100%", maxWidth: 420, alignSelf: "center" },
  error: { color: colors.error },
});
