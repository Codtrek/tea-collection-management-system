
import React, { useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
} from "react-native";

import { Ionicons } from "@expo/vector-icons";

import { Pill } from "@/components/ui/demo-teacollector-pill";
import { Btn } from "@/components/ui/demo-teacollector-button";
import ConfirmationWarning from "@/components/ui/demo-teacollector-confirmationWarning";

import { colors } from "@/theme/colors";
import { fonts } from "@/theme/fonts";

/* =========================================================
   HOME / STATS CARDS
   These lightweight statistic cards are used on the home screen
   to show high-level metrics (pending, loaded, delivered, collected).
   They follow the colors defined in theme/colors.ts and expose a
   small API so the home screen can pass an array of stats.
========================================================= */

interface StatCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  variant?: "primary" | "success" | "warning" | "muted";
  iconName?: React.ComponentProps<typeof Ionicons>["name"];
  onPress?: () => void;
}

export const StatCard: React.FC<StatCardProps> = ({
  title,
  value,
  subtitle,
  variant = "primary",
  iconName,
  onPress,
}) => {
  const bg =
    variant === "primary"
      ? colors.primary
      : variant === "success"
      ? colors.success
      : variant === "warning"
      ? colors.warning
      : colors.surface; // muted fallback

  const textColor =
    variant === "primary" || variant === "success" || variant === "warning"
      ? colors.white
      : colors.primary;

  return (
    <TouchableOpacity
      activeOpacity={onPress ? 0.85 : 1}
      onPress={onPress}
      style={[
        statStyles.statCard,
        { backgroundColor: variant === "muted" ? colors.surface : bg },
      ]}
    >
      <View style={statStyles.statRow}>
        {iconName && (
          <View
            style={[
              statStyles.iconWrap,
              { backgroundColor:bg },
            ]}
          >
            <Ionicons
              name={iconName}
             size={33}
              color={variant === "muted" ? colors.text.primary : colors.text.inverse}
            />
          </View>
        )}

        <View style={statStyles.statTextWrap}>
          <Text
            style={[
              statStyles.statValue,
              { color: variant === "muted" ? colors.text.muted : colors.white },
            ]}
            numberOfLines={1}
          >
            {value}
          </Text>

          <Text
            style={[
              statStyles.statTitle,
              { color: variant === "muted" ?  colors.text.muted : colors.white },
            ]}
            numberOfLines={1}
          >
            {title}
          </Text>

          {subtitle ? (
            <Text style={[statStyles.statSubtitle, { color: colors.text.muted }]}>
              {subtitle}
            </Text>
          ) : null}
        </View>
      </View>
    </TouchableOpacity>
  );
};

interface HomeStatsRowProps {
  stats: Array<{
    id: string;
    title: string;
    value: string | number;
    subtitle?: string;
    variant?: "primary" | "success" | "warning" | "muted";
    iconName?: React.ComponentProps<typeof Ionicons>["name"];
    onPress?: () => void;
  }>;
  style?: any;
}

export const HomeStatsRow: React.FC<HomeStatsRowProps> = ({ stats, style }) => {
  return (
    <View style={[statStyles.rowWrap, style]}>
      {stats.map((s) => (
        <StatCard
          key={s.id}
          title={s.title}
          value={s.value}
          subtitle={s.subtitle}
          variant={s.variant}
          iconName={s.iconName}
          onPress={s.onPress}
        />
      ))}
    </View>
  );
};

/* =========================================================
   FERTILIZER REQUEST CARD
========================================================= */

interface FertRequestCardProps {
  request: any;
  onViewDetails?: (request: any) => void;
  onAcceptFertilizer?: (request: any) => void;
  onLoadFertilizer?: (request: any) => void;
  onNavigateToFertilizerEstate?: (request: any) => void;
  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (request: any) => void;
  onStartSelection?: (request: any) => void;
}

export const FertRequestCard = ({
  request,
  onViewDetails,
  onAcceptFertilizer,
  onLoadFertilizer,
  onNavigateToFertilizerEstate,
  selectionMode = false,
  selected = false,
  onToggleSelect,
  onStartSelection,
}: FertRequestCardProps) => {
  const [showAcceptConfirmation, setShowAcceptConfirmation] = useState(false);
  const canCancel = ["pending", "confirmed", "loaded"].includes(request.status);

  const statusMap: any = {
    pending: {
      label: "Pending",
      action: "Accept Request",
      handler: onAcceptFertilizer,
    },

    confirmed: {
      label: "Confirmed",
      action: "Load Fertilizer",
      handler: onLoadFertilizer,
    },

    loaded: {
      label: "Loaded",
      action: "Navigate to Estate",
      handler: onNavigateToFertilizerEstate,
    },

    delivered: {
      label: "Delivered",
      action: null,
      handler: null,
    },

    declined: {
      label: "Declined",
      action: null,
      handler: null,
    },

    cancelled: {
      label: "Cancelled",
      action: null,
      handler: null,
    },
  };

  const currentStatus = statusMap[request.status];

  return (
    <>
    <View style={[styles.card, selected && styles.selectedCard]}>
      {/* =========================
          HEADER
      ========================= */}

      <TouchableOpacity
        style={styles.header}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel={`View ${request.estateName || "tea estate"} fertilizer request details`}
        disabled={selectionMode && !canCancel}
        onLongPress={() => {
          if (!canCancel) return;
          if (selectionMode) {
            onToggleSelect?.(request);
          } else {
            onStartSelection?.(request);
          }
        }}
        onPress={() => {
          if (selectionMode) {
            onToggleSelect?.(request);
            return;
          }
          onViewDetails?.(request);
        }}
      >
        <View style={styles.mainInfo}>
          <Text style={styles.title}>
            {request.estateName || "Tea Estate"}
          </Text>

          <Text style={styles.subtitle}>
            {request.fertilizerType || "Fertilizer"} ·{" "}
            {request.quantity} kg
          </Text>

          <Text style={styles.timeText}>
            {request.status === "pending" &&
              `Requested at ${request.requestedAt}`}

            {request.status === "confirmed" &&
              `Confirmed at ${request.confirmedAt}`}

            {request.status === "loaded" &&
              `Loaded at ${request.loadedAt}`}

            {request.status === "delivered" &&
              `Delivered at ${request.deliveredAt}`}

            {request.status === "cancelled" &&
              `Cancelled at ${request.cancelledAt}`}
          </Text>

          {["pending", "confirmed", "loaded"].includes(request.status) &&
            request.estimatedDistanceKm != null && (
              <Text style={styles.estimatedDistance}>
                Estimated distance: ~{request.estimatedDistanceKm} km
              </Text>
            )}

          {(request.status === "declined" || request.status === "cancelled") &&
            request.reason && (
              <Text style={styles.reasonText}>Reason: {request.reason}</Text>
            )}
        </View>

        <View style={styles.statusSelection}>
          <Pill status={request.status} />
          {selectionMode && canCancel && (
            <Ionicons
              name={selected ? "checkmark-circle" : "ellipse-outline"}
              size={24}
              color={selected ? colors.primary : colors.text.tertiary}
            />
          )}
        </View>
      </TouchableOpacity>

      {/* =========================
          BUTTONS
      ========================= */}

      {!selectionMode && (
        <View style={styles.buttonRow}>
          <View style={styles.buttonWrapper}>
            <Btn
              variant="secondary"
              small
              block
              onPress={() => onViewDetails?.(request)}
            >
              View Details
            </Btn>
          </View>

          {currentStatus?.action && (
            <View style={styles.buttonWrapper}>
              <Btn
                variant="primary"
                small
                block
                onPress={() => {
                  if (request.status === "pending") {
                    setShowAcceptConfirmation(true);
                    return;
                  }
                  currentStatus.handler?.(request);
                }}
              >
                {currentStatus.action}
              </Btn>
            </View>
          )}
        </View>
      )}
    </View>
    <ConfirmationWarning
      visible={showAcceptConfirmation}
      title="Accept this fertilizer request?"
      message={`You are confirming the fertilizer request from ${request.estateName || "this estate"}.`}
      confirmLabel="Accept request"
      intent="success"
      onCancel={() => setShowAcceptConfirmation(false)}
      onConfirm={() => {
        setShowAcceptConfirmation(false);
        onAcceptFertilizer?.(request);
      }}
    />
    </>
  );
};

/* =========================================================
   TEA COLLECTION STOP CARD
========================================================= */

interface StopCardProps {
  stop: any;

  /*
   * Existing flow:
   * Pending -> request details
   */
  onViewDetails?: (stop: any) => void;

  /*
   * Existing flow:
   * Accepted -> continue collection process
   */
  onArrivedDetails?: (stop: any) => void;

  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (stop: any) => void;
  onStartSelection?: (stop: any) => void;

  /*
   * NEW:
   * Accepted -> navigate to particular tea estate
   */
  onGoToEstate?: (stop: any) => void;
}

export const StopCard = ({
  stop,
  onViewDetails,
  onArrivedDetails,
  onGoToEstate,
  selectionMode = false,
  selected = false,
  onToggleSelect,
  onStartSelection,
}: StopCardProps) => {
  const isPending = stop.status === "pending";
  const isAccepted = stop.status === "accepted";
  const isLoaded = stop.status === "loaded";
  const isDelivered = stop.status === "delivered";
  const isRejected = stop.status === "rejected";
  const isCancelled = stop.status === "cancelled";

  return (
    <View style={[styles.card, selected && styles.selectedCard]}>
      {/* =================================================
          MAIN CARD CONTENT

          Pending:
          tapping the card continues to existing details flow.

          Accepted:
          tapping the card continues to existing
          collection/arrival flow.

          This is IMPORTANT — we are not removing
          onArrivedDetails.
      ================================================== */}

        <TouchableOpacity
          disabled={!isPending && !isAccepted}
          activeOpacity={0.85}
          onLongPress={() => {
            if (!isPending && !isAccepted) return;

            if (!selectionMode) {
              onStartSelection?.(stop);
            } else {
              onToggleSelect?.(stop);
            }
          }}
          onPress={() => {

            if (selectionMode) {
                  if (isPending || isAccepted) {
                    onToggleSelect?.(stop);
                }
                return;
            }

            if (isPending) {
              onViewDetails?.(stop);
            }

            if (isAccepted) {
              onArrivedDetails?.(stop);
            }
          }}
        >
        {/* =================================================
            HEADER
        ================================================== */}

        <View style={styles.header}>
          {/* Estate Information */}

          <View style={styles.mainInfo}>
            <View style={styles.estateNameRow}>
              <Text style={styles.title}>
                {stop.name || "Tea Estate"}
              </Text>
              {stop.manualRequest && (
                <View
                  accessible
                  accessibilityLabel="Manually created request"
                  style={styles.manualBadge}
                >
                  <Text style={styles.manualBadgeText}>M</Text>
                </View>
              )}
            </View>

            {(stop.location || stop.address) && (
              <Text style={styles.subtitle}>
                {stop.location || stop.address}
              </Text>
            )}

            {/* Status Information */}

            <Text style={styles.timeText}>

              {isPending &&
                `Owner: ${stop.owner || "Estate Owner"}`}

              {isAccepted &&
                `Accepted at ${stop.acceptedAt || "—"}`}

              {isRejected &&
                `Rejected at ${stop.rejectedAt || "—"}`}

              {isCancelled &&
                (stop.cancelledAt
                  ? `Cancelled at ${stop.cancelledAt}`
                  : "Cancelled by estate owner")}

              {isLoaded &&
                (stop.collectionNote?.trim()
                  ? `Note: ${stop.collectionNote.trim()}`
                  : "")}

              {isDelivered &&
                "✓ Completed"}
            </Text>
          </View>

          {/* Status */}

          <Pill
            status={
              stop.mismatch && isDelivered
                ? "mismatch"
                : stop.status
            }
          />
          {selectionMode && (isPending || isAccepted) && (
            <View style={[styles.selectionIndicator, selected && styles.selectionIndicatorSelected]}>
              {selected && <Ionicons name="checkmark" size={15} color={colors.white} />}
            </View>
          )}
        </View>

        {/* =================================================
            PENDING REQUEST
        ================================================== */}

        {isPending && !selectionMode && (
          <>
            {/* Estimated weight + distance */}

            <View style={styles.metaRow}>
              {stop.estimatedWeight > 0 && (
                <Text style={styles.metaText}>~{stop.estimatedWeight} kg estimated</Text>
              )}

              {stop.dist != null && (
                <Text style={styles.metaText}>
                  {stop.dist} km
                </Text>
              )}
            </View>

            {/* Existing View Details button */}

            <Btn
              variant="secondary"
              small
              block
              onPress={() => onViewDetails?.(stop)}
              style={styles.viewDetailsButton}
            >
              View Details
            </Btn>
          </>
        )}

        {/* =================================================
            ACCEPTED REQUEST
        ================================================== */}

        {isAccepted && !selectionMode && (
          <>
            {/* Keep existing accepted information */}

            <View style={styles.metaRow}>
              {stop.estimatedWeight > 0 && (
                <Text style={styles.metaText}>~{stop.estimatedWeight} kg estimated</Text>
              )}

              {stop.dist != null && (
                <Text style={styles.metaText}>
                  {stop.dist} km
                </Text>
              )}
            </View>

          </>
        )}

        {/* =================================================
            LOADED REQUEST

            Keep existing loaded information.

            Factory navigation is NOT added here.
            It remains in DemoTeaCollectorCollect.
        ================================================== */}

        {isLoaded && (
          <View style={styles.loadedDetails}>
            <Text style={styles.metaText}>{stop.actualWeight || 0} kg collected</Text>
          </View>
        )}

        {/* =================================================
            DELIVERED
        ================================================== */}

        {isDelivered && (
          <View style={styles.weightBreakdown}>
            <Text style={styles.mutedMetaText}>{stop.actualWeight || 0} kg delivered</Text>
          </View>
        )}

        {/* =================================================
            CANCELLED
        ================================================== */}
        {isCancelled && (
          <View style={styles.cancelledContainer}>
            <Text style={styles.cancelledText}>
              {stop.source === "backend" ? "Owner cancellation reason" : "Reason"}:{" "}
              {stop.reason || "Cancelled"}
            </Text>

            {Boolean(stop.note?.trim()) && (
              <Text style={styles.cancelledNote}>
                Note: {stop.note}
              </Text>
            )}
          </View>
        )}
        {isRejected && (
          <View style={styles.cancelledContainer}>
            <Text style={styles.cancelledText}>
              Rejection reason: {stop.reason || "No reason recorded"}
            </Text>
          </View>
        )}
      </TouchableOpacity>

      {/* =================================================
          NEW NAVIGATION BUTTON

          This is OUTSIDE the TouchableOpacity.

          Therefore:
          - Clicking the card -> existing collection flow
          - Clicking Navigate -> estate navigation

          They are completely separate actions.
      ================================================== */}

      {isAccepted && (
        <View style={styles.actionContainer}>
          <Btn
            variant="navigation"
            small
            block
            onPress={() => {
              console.log(
                "Navigate to estate:",
                stop.name
              );

              onGoToEstate?.(stop);
            }}
          >
            Navigate to Estate
          </Btn>
        </View>
      )}

    </View>
  );
};

const statStyles = StyleSheet.create({
 rowWrap: {
   flexDirection: "row",
   flexWrap: "wrap",
   gap: 10,
   marginBottom: 12,
 },

 statCard: {
   width: "48%",
   borderRadius: 16,
   paddingVertical: 18,
   paddingHorizontal: 16,
   marginBottom: 12,
   shadowColor: "#000",
   shadowOpacity: 0.04,
   shadowRadius: 8,
   elevation: 2,
   borderWidth: 1,
   borderColor: colors.border.light,
   alignSelf: "flex-start",
 },


 statRow: {
   flexDirection: "row",
   alignItems: "center",
   gap: 10,
 },

 iconWrap: {
   width: 60,
   height: 60,
   borderRadius: 16,
   alignItems: "center",
   justifyContent: "center",
   marginRight: 12,
 },


 statTextWrap: {
   flex: 1,
 },

 statValue: {
   fontFamily: fonts.display,
   fontSize: 26,
   fontWeight: "700",
   lineHeight: 30,
 },

 statTitle: {
   fontSize: 14,
   marginTop: 4,
 },

 statSubtitle: {
   fontSize: 11,
   marginTop: 6,
 },
});

/* =========================================================
  STYLES
========================================================= */

const styles = StyleSheet.create({
  /* =======================================================
     COMMON CARD
  ======================================================= */

  card: {
    borderRadius: 16,
    padding: 16,
    marginBottom: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border.light,
  },

  selectedCard: {
    backgroundColor: colors.successBackground,
    borderColor: colors.primary,
    borderWidth: 2,
  },

  selectionIndicator: {
    width: 24,
    height: 24,
    marginLeft: 8,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.border.focused,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.background,
  },

  selectionIndicatorSelected: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },

  /* =======================================================
     HEADER
  ======================================================= */

  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },

  statusSelection: {
    alignItems: "center",
    gap: 8,
  },

  estateNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },

  manualBadge: {
    width: 18,
    height: 18,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 9,
    backgroundColor: colors.successBackground,
    borderWidth: 1,
    borderColor: colors.success,
  },

  manualBadgeText: {
    color: colors.success,
    fontFamily: fonts.default,
    fontSize: 11,
    fontWeight: "700",
  },

  mainInfo: {
    flex: 1,
  },

  title: {
    fontFamily: fonts.display,
    fontWeight: "600",
    fontSize: 16,
    color: colors.text.primary,
  },

  subtitle: {
    fontSize: 12,
    marginTop: 2,
    color: colors.text.muted,
  },

  timeText: {
    fontSize: 12,
    marginTop: 4,
    color: colors.text.muted,
  },

  estimatedDistance: {
    fontFamily: fonts.default,
    fontSize: 12,
    marginTop: 4,
    color: colors.primary,
  },

  reasonText: {
    fontSize: 12,
    marginTop: 4,
    color: colors.error,
  },

  /* =======================================================
     META INFORMATION
  ======================================================= */

  metaRow: {
    flexDirection: "row",
    gap: 14,
    marginTop: 10,
  },

  weightBreakdown: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 14,
    marginTop: 10,
  },

  loadedDetails: {
    gap: 4,
    marginTop: 10,
  },

  metaText: {
    fontFamily: fonts.default,
    fontSize: 12,
    color: colors.text.primaryGreen,
  },

  mutedMetaText: {
    fontFamily: fonts.default,
    fontSize: 12,
    color: colors.text.muted,
  },

  /* =======================================================
     PENDING → VIEW DETAILS
  ======================================================= */

  viewDetailsButton: {
    width: "100%",
    marginTop: 12,
  },

  /* =======================================================
     ACCEPTED → EXISTING FLOW
  ======================================================= */

  continueContainer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    width: "100%",
    marginTop: 12,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1.5,
    borderColor: colors.border.focused,
  },

  continueText: {
    fontWeight: "600",
    fontSize: 13,
    color: colors.text.primaryGreen,
  },

  /* =======================================================
     ACCEPTED → NEW ESTATE NAVIGATION
  ======================================================= */

  actionContainer: {
    marginTop: 14,
    width: "100%",
  },

  /* =======================================================
     CANCELLED
  ======================================================= */

  cancelledContainer: {
    flexDirection: "column",
    alignItems: "flex-start",
    gap: 4,
    marginTop: 10,
  },

  cancelledText: {
    fontFamily: fonts.default,
    fontSize: 12,
    color: colors.text.muted,
  },

  cancelledNote: {
    fontFamily: fonts.default,
    fontSize: 12,
    color: colors.text.muted,
  },

  /* =======================================================
     FERTILIZER BUTTONS
  ======================================================= */

  buttonRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 12,
  },

  buttonWrapper: {
    flex: 1,
  },
});
