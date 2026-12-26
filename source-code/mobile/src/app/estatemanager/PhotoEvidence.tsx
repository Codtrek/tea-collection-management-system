import React, { useCallback, useEffect, useState } from "react";
import * as ImagePicker from "expo-image-picker";
import * as Location from "expo-location";

import {
  Alert,
  AppState,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";

import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";

import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";

import AppCard from "@/components/ui/AppCard";
import AppText from "@/components/ui/AppText";
import GeneralHeader from "@/components/ui/GeneralHeader";

import { colors } from "@/theme/colors";
import { spacing } from "@/theme/spacing";
import {
  getOfflinePhotoQueue,
  removeQueuedPhoto,
  syncOfflinePhotoQueue,
  uploadOrQueuePhoto,
} from "@/utils/offlinePhotoQueue";

type UploadStatus = "uploading" | "uploaded" | "pending" | "rejected" | "failed";

type EvidenceItem = {
  id: string;
  category: string;
  title: string;
  date: string;
  time: string;
  uri?: string;
  remoteUrl?: string;
  latitude?: number;
  longitude?: number;
  uploadStatus?: UploadStatus;
  errorMessage?: string;
};

const evidenceItems: EvidenceItem[] = [
  {
    id: "1",
    category: "Leaf Health",
    title: "Block A-12 Inspection",
    date: "OCT 24, 2023",
    time: "10:30 AM",
  },
  {
    id: "2",
    category: "General",
    title: "Terrace Perimeter Check",
    date: "OCT 23, 2023",
    time: "04:15 PM",
  },
  {
    id: "3",
    category: "Factory",
    title: "Processing Unit 04",
    date: "OCT 23, 2023",
    time: "09:08 AM",
  },
  {
    id: "4",
    category: "Botanical",
    title: "Tea Plant Growth",
    date: "OCT 22, 2023",
    time: "02:20 PM",
  },
];

const STATUS_LABELS: Record<UploadStatus, string> = {
  uploading: "Uploading...",
  uploaded: "Uploaded",
  pending: "Saved Offline",
  rejected: "Rejected",
  failed: "Upload Failed",
};

async function captureCurrentCoords(): Promise<
  { latitude: number; longitude: number } | undefined
> {
  try {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) {
      return undefined;
    }
    const position = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    return {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
    };
  } catch {
    // Do not block field evidence capture if GPS is unavailable or times out.
    return undefined;
  }
}

export default function PhotoEvidence() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [capturedEvidence, setCapturedEvidence] = useState<EvidenceItem[]>([]);
  const [syncing, setSyncing] = useState(false);

  const pendingCount = capturedEvidence.filter(
    (item) => item.uploadStatus === "pending",
  ).length;

  const dismissRejectedPhoto = useCallback(async (id: string) => {
    await removeQueuedPhoto(id);
    setCapturedEvidence((current) => current.filter((item) => item.id !== id));
  }, []);

  const syncPendingPhotos = useCallback(async () => {
    setSyncing(true);
    try {
      const result = await syncOfflinePhotoQueue();
      if (result.uploaded.length === 0 && result.failed.length === 0) {
        return;
      }

      const uploadedMap = new Map(
        result.uploaded.map((entry) => [entry.id, entry.result.url]),
      );
      const failedMap = new Map(
        result.failed.map((entry) => [entry.id, entry]),
      );

      setCapturedEvidence((current) =>
        current.map((item) => {
          const remoteUrl = uploadedMap.get(item.id);
          if (remoteUrl) {
            return {
              ...item,
              remoteUrl,
              uploadStatus: "uploaded",
              errorMessage: undefined,
            };
          }
          const failure = failedMap.get(item.id);
          if (failure) {
            return {
              ...item,
              uploadStatus: failure.retryable ? "pending" : "rejected",
              errorMessage: failure.error,
            };
          }
          return item;
        }),
      );
    } finally {
      setSyncing(false);
    }
  }, []);

  // Load saved offline photos (pending and rejected) and attempt to sync on mount
  useEffect(() => {
    let active = true;

    (async () => {
      const queued = await getOfflinePhotoQueue();
      if (!active || queued.length === 0) {
        return;
      }

      setCapturedEvidence((current) => {
        const existingIds = new Set(current.map((item) => item.id));
        const restored: EvidenceItem[] = queued
          .filter((item) => !existingIds.has(item.id))
          .map((item) => ({
            id: item.id,
            category: item.category,
            title: item.title,
            date: item.date,
            time: item.time,
            uri: item.uri,
            latitude: item.latitude,
            longitude: item.longitude,
            uploadStatus: item.status === "rejected" ? "rejected" : "pending",
            errorMessage: item.lastError,
          }));
        return [...restored, ...current];
      });

      await syncPendingPhotos();
    })();

    return () => {
      active = false;
    };
  }, [syncPendingPhotos]);

  // Retry queued uploads automatically whenever app returns to foreground
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void syncPendingPhotos();
      }
    });
    return () => subscription.remove();
  }, [syncPendingPhotos]);

  const allEvidenceItems = [...capturedEvidence, ...evidenceItems];

  // Capture photo evidence with optional GPS coordinates and upload (or queue offline)
  const captureEvidence = async () => {
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();

      if (!permission.granted) {
        Alert.alert(
          "Camera Permission Required",
          "Allow Harboost to access your camera to capture photo evidence.",
        );
        return;
      }

      const [result, coords] = await Promise.all([
        ImagePicker.launchCameraAsync({
          mediaTypes: ["images"],
          allowsEditing: false,
          quality: 0.8,
        }),
        captureCurrentCoords(),
      ]);

      const asset = result.assets?.[0];
      if (result.canceled || !asset?.uri) {
        return;
      }

      const now = new Date();
      const date = now
        .toLocaleDateString("en-US", {
          month: "short",
          day: "2-digit",
          year: "numeric",
        })
        .toUpperCase();
      const time = now.toLocaleTimeString("en-US", {
        hour: "2-digit",
        minute: "2-digit",
      });

      const id = `captured-${now.getTime()}`;
      const newEvidence: EvidenceItem = {
        id,
        category: "Captured Photo",
        title: "Field Evidence",
        date,
        time,
        uri: asset.uri,
        latitude: coords?.latitude,
        longitude: coords?.longitude,
        uploadStatus: "uploading",
      };

      setCapturedEvidence((current) => [newEvidence, ...current]);

      try {
        const outcome = await uploadOrQueuePhoto({
          id,
          uri: asset.uri,
          mimeType: asset.mimeType ?? undefined,
          fileName: asset.fileName ?? undefined,
          category: newEvidence.category,
          title: newEvidence.title,
          date,
          time,
          latitude: coords?.latitude,
          longitude: coords?.longitude,
        });

        if (outcome.status === "uploaded") {
          setCapturedEvidence((current) =>
            current.map((item) =>
              item.id === id
                ? {
                    ...item,
                    remoteUrl: outcome.result.url,
                    uploadStatus: "uploaded",
                    errorMessage: undefined,
                  }
                : item,
            ),
          );
        } else {
          setCapturedEvidence((current) =>
            current.map((item) =>
              item.id === id
                ? {
                    ...item,
                    uploadStatus: "pending",
                    errorMessage: outcome.reason,
                  }
                : item,
            ),
          );
          Alert.alert(
            "Saved Offline",
            "Your connection is too weak to upload right now. This photo has been saved on your device and will retry automatically.",
          );
        }
      } catch (uploadError) {
        const message =
          uploadError instanceof Error
            ? uploadError.message
            : "Could not upload photo evidence.";
        setCapturedEvidence((current) =>
          current.map((item) =>
            item.id === id
              ? { ...item, uploadStatus: "failed", errorMessage: message }
              : item,
          ),
        );
        Alert.alert("Upload Failed", message);
      }
    } catch (error) {
      console.error("Unable to open camera:", error);

      Alert.alert(
        "Camera Error",
        "The camera could not be opened. Please close and reopen the app, then try again.",
      );
    }
  };

  return (
    <SafeAreaView
      style={styles.container}
      edges={["top", "left", "right"]}
    >
      <View style={styles.screen}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingBottom: spacing.xl * 2 + insets.bottom,
            },
          ]}
        >
          {/* GENERAL HEADER */}
          <GeneralHeader
            title="Your Estate Name"
            description="Estate Manager"
            onNotificationPress={() =>
              router.push("/estatemanager/Notification")
            }
          />

          {/* PAGE TITLE */}
          <View style={styles.pageTitleRow}>
            <Ionicons
              name="images-outline"
              size={20}
              color={colors.text.primary}
            />

            <AppText
              variant="subHeading"
              style={styles.pageTitle}
            >
              Photo Evidence
            </AppText>
          </View>

          {/* OFFLINE QUEUE BANNER */}
          {pendingCount > 0 && (
            <View style={styles.offlineBanner}>
              <View style={styles.offlineBannerTextWrap}>
                <Ionicons
                  name="cloud-offline-outline"
                  size={18}
                  color={colors.warning}
                />
                <AppText
                  variant="caption"
                  style={styles.offlineBannerText}
                >
                  {pendingCount} photo{pendingCount === 1 ? "" : "s"} saved
                  offline waiting for signal
                </AppText>
              </View>
              <Pressable
                style={styles.retryButton}
                onPress={() => void syncPendingPhotos()}
                disabled={syncing}
                accessibilityRole="button"
                accessibilityLabel="Retry uploading offline photos"
              >
                <AppText
                  variant="caption"
                  style={styles.retryButtonText}
                >
                  {syncing ? "Syncing..." : "Retry Now"}
                </AppText>
              </Pressable>
            </View>
          )}

          {/* CAPTURE EVIDENCE CARD */}
          <View style={styles.captureCard}>
            <Pressable
              style={({ pressed }) => [
                styles.cameraButton,
                pressed && styles.cameraButtonPressed,
              ]}
              onPress={captureEvidence}
              accessibilityRole="button"
              accessibilityLabel="Capture photo evidence"
            >
              <Ionicons
                name="camera"
                size={27}
                color={colors.white}
              />
            </Pressable>

            <AppText
              variant="bodySmall"
              style={styles.captureTitle}
            >
              Capture Evidence
            </AppText>

            <AppText
              variant="caption"
              style={styles.captureDescription}
            >
              Tap to add a geo-tagged field photo
            </AppText>
          </View>

          {/* RECENT UPLOADS HEADER */}
          <View style={styles.uploadHeader}>
            <AppText
              variant="caption"
              style={styles.sectionTitle}
            >
              Recent Uploads
            </AppText>

            <AppText
              variant="caption"
              style={styles.sortText}
            >
              Sort: Newest
            </AppText>
          </View>

          {/* RECENT UPLOADS USING APPCARD */}
          <View style={styles.evidenceList}>
            {allEvidenceItems.map((item, index) => (
              <AppCard key={item.id}>
                <View style={styles.evidenceContent}>
                  {/* IMAGE */}
                  <View style={styles.imageContainer}>
                    <Image
                      source={{
                        uri:
                          item.uri ??
                          item.remoteUrl ??
                          (index === 0
                            ? "https://images.unsplash.com/photo-1594631252845-29fc4cc8cde9"
                            : index === 1
                              ? "https://images.unsplash.com/photo-1500382017468-9049fed747ef"
                              : index === 2
                                ? "https://images.unsplash.com/photo-1565793298595-6a879b1d9492"
                                : "https://images.unsplash.com/photo-1516214104703-d870798883c5"),
                      }}
                      style={styles.evidenceImage}
                    />
                  </View>

                  {/* EVIDENCE DETAILS */}
                  <View style={styles.evidenceDetails}>
                    <View style={styles.badgeRow}>
                      <View style={styles.categoryContainer}>
                        <AppText
                          variant="caption"
                          style={styles.categoryText}
                        >
                          {item.category}
                        </AppText>
                      </View>

                      {item.uploadStatus && (
                        <View
                          style={[
                            styles.statusBadge,
                            item.uploadStatus === "pending" &&
                              styles.statusPending,
                            (item.uploadStatus === "failed" ||
                              item.uploadStatus === "rejected") &&
                              styles.statusFailed,
                            item.uploadStatus === "uploaded" &&
                              styles.statusUploaded,
                          ]}
                        >
                          <AppText
                            variant="caption"
                            style={[
                              styles.statusText,
                              item.uploadStatus === "pending" &&
                                styles.statusPendingText,
                              (item.uploadStatus === "failed" ||
                                item.uploadStatus === "rejected") &&
                                styles.statusFailedText,
                            ]}
                          >
                            {STATUS_LABELS[item.uploadStatus]}
                          </AppText>
                        </View>
                      )}
                    </View>

                    <AppText
                      variant="bodySmall"
                      style={styles.evidenceTitle}
                      numberOfLines={1}
                    >
                      {item.title}
                    </AppText>

                    <View style={styles.dateRow}>
                      <Ionicons
                        name="time-outline"
                        size={12}
                        color={colors.text.secondary}
                      />

                      <AppText
                        variant="caption"
                        style={styles.dateText}
                      >
                        {item.date} · {item.time}
                      </AppText>
                    </View>

                    {typeof item.latitude === "number" &&
                      typeof item.longitude === "number" && (
                        <View style={styles.dateRow}>
                          <Ionicons
                            name="location-outline"
                            size={12}
                            color={colors.text.secondary}
                          />
                          <AppText
                            variant="caption"
                            style={styles.dateText}
                          >
                            {item.latitude.toFixed(4)}, {item.longitude.toFixed(4)}
                          </AppText>
                        </View>
                      )}

                    {item.uploadStatus === "rejected" && item.errorMessage && (
                      <View style={styles.rejectedRow}>
                        <AppText
                          variant="caption"
                          style={styles.rejectedReasonText}
                          numberOfLines={2}
                        >
                          {item.errorMessage}
                        </AppText>
                        <Pressable
                          style={styles.dismissButton}
                          onPress={() => void dismissRejectedPhoto(item.id)}
                          accessibilityRole="button"
                          accessibilityLabel={`Dismiss rejected photo ${item.title}`}
                        >
                          <AppText
                            variant="caption"
                            style={styles.dismissButtonText}
                          >
                            Dismiss
                          </AppText>
                        </Pressable>
                      </View>
                    )}
                  </View>

                  {/* MORE BUTTON */}
                  <Pressable
                    style={styles.moreButton}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`More options for ${item.title}`}
                  >
                    <Ionicons
                      name="ellipsis-vertical"
                      size={16}
                      color={colors.text.secondary}
                    />
                  </Pressable>
                </View>
              </AppCard>
            ))}
          </View>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

// STYLES
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.black,
  },

  screen: {
    flex: 1,
    backgroundColor: colors.surface,
  },

  scrollContent: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },

  // PAGE TITLE
  pageTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: spacing.md,
  },

  pageTitle: {
    color: colors.text.primary,
    marginLeft: spacing.xs,
  },

  // OFFLINE BANNER
  offlineBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.warning,
    borderRadius: 8,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    marginBottom: spacing.md,
    gap: spacing.sm,
  },

  offlineBannerTextWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },

  offlineBannerText: {
    color: colors.text.primary,
    flex: 1,
  },

  retryButton: {
    backgroundColor: colors.warning,
    borderRadius: 6,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
  },

  retryButtonText: {
    color: colors.white,
  },

  // CAPTURE EVIDENCE
  captureCard: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border.light,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: spacing.md,
    marginBottom: spacing.lg,
  },

  cameraButton: {
    width: 60,
    height: 60,
    borderRadius: 8,
    backgroundColor: colors.success,
    alignItems: "center",
    justifyContent: "center",
  },

  cameraButtonPressed: {
    opacity: 0.8,
  },

  captureTitle: {
    color: colors.text.primary,
    marginTop: spacing.sm,
  },

  captureDescription: {
    color: colors.text.secondary,
    marginTop: spacing.xs,
  },

  // RECENT UPLOADS HEADER
  uploadHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: spacing.sm,
  },

  sectionTitle: {
    color: colors.primary,
  },

  sortText: {
    color: colors.text.secondary,
  },

  // EVIDENCE LIST
  evidenceList: {
    width: "100%",
  },

  evidenceContent: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },

  imageContainer: {
    width: 72,
    height: 76,
    borderRadius: 8,
    overflow: "hidden",
    backgroundColor: colors.surface,
  },

  evidenceImage: {
    width: "100%",
    height: "100%",
    resizeMode: "cover",
  },

  evidenceDetails: {
    flex: 1,
    minWidth: 0,
    justifyContent: "center",
  },

  badgeRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 3,
  },

  categoryContainer: {
    alignSelf: "flex-start",
    backgroundColor: colors.successBackground,
    borderRadius: 3,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },

  categoryText: {
    color: colors.primary,
  },

  statusBadge: {
    borderRadius: 3,
    paddingHorizontal: 5,
    paddingVertical: 2,
    backgroundColor: colors.surface,
  },

  statusUploaded: {
    backgroundColor: colors.successBackground,
  },

  statusPending: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.warning,
  },

  statusFailed: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.error,
  },

  statusText: {
    color: colors.primary,
  },

  statusPendingText: {
    color: colors.warning,
  },

  statusFailedText: {
    color: colors.error,
  },

  evidenceTitle: {
    color: colors.text.primary,
  },

  dateRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 3,
  },

  dateText: {
    color: colors.text.secondary,
    marginLeft: 3,
  },

  rejectedRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.xs,
    marginTop: 4,
  },

  rejectedReasonText: {
    color: colors.error,
    flex: 1,
  },

  dismissButton: {
    borderWidth: 1,
    borderColor: colors.error,
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },

  dismissButtonText: {
    color: colors.error,
  },

  moreButton: {
    width: 26,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
});
