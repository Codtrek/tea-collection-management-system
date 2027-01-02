import { Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { useState } from "react";
import { cancelCollectionRequest, patchCollectionRequest, type OwnerCollectionRequest } from "@/app/services/api/collection-request.api";
import { AppButton, AppText } from "@/components/ui";
import { colors, spacing } from "@/theme";

interface Props {
  request: OwnerCollectionRequest;
  onClose: () => void;
  onUpdated: (request: OwnerCollectionRequest) => void;
}

export function CollectionRequestDetailsModal({ request, onClose, onUpdated }: Props) {
  const [editing, setEditing] = useState(false);
  const [weight, setWeight] = useState(request.teaWeightKg ?? "");
  const [notes, setNotes] = useState(request.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancellingRequest, setCancellingRequest] = useState(false);
  const [error, setError] = useState("");

  async function cancelRequest() {
    const reason = cancelReason.trim();
    if (!reason) {
      setError("Enter a reason for cancelling this request.");
      return;
    }
    setCancellingRequest(true);
    setError("");
    try {
      const result = await cancelCollectionRequest(request.id, reason);
      onUpdated({ ...request, ...result });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not cancel the request.");
    } finally {
      setCancellingRequest(false);
    }
  }

  function startEditing() {
    setWeight(request.teaWeightKg ?? "");
    setNotes(request.notes ?? "");
    setError("");
    setEditing(true);
  }

  async function saveRequest() {
    const input = weight.trim();
    const value = Number(input);
    if (!/^\d+(?:\.\d{1,2})?$/.test(input) || value <= 0 || value > 99999999.99) {
      setError("Invalid weight.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      const updatedNotes = notes.trim() || null;
      await patchCollectionRequest(request.id, {
        teaWeightKg: value,
        notes: updatedNotes,
      });
      onUpdated({
        ...request,
        teaWeightKg: value.toFixed(2),
        notes: updatedNotes,
      });
      setEditing(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the request.");
    } finally {
      setSaving(false);
    }
  }

  const close = () => { if (!cancellingRequest && !saving) onClose(); };
  return (
    <Modal transparent animationType="fade" onRequestClose={close}>
      <View style={styles.overlay}>
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityLabel="Close request details"
          accessibilityRole="button"
          onPress={close}
        />
        <View style={styles.dialog} accessibilityViewIsModal>
          <ScrollView contentContainerStyle={styles.details} keyboardShouldPersistTaps="handled">
            <AppText variant="subHeading">{request.estate.name}</AppText>
            <AppText>Status: {request.status === "open" ? "Pending" : request.status}</AppText>
            <AppText>Requested: {new Date(request.createdAt).toLocaleString()}</AppText>
            {request.cancelledAt && <AppText>Cancelled: {new Date(request.cancelledAt).toLocaleString()}</AppText>}
            {request.cancellationReason && <AppText>Cancellation reason: {request.cancellationReason}</AppText>}
            <AppText>Requested by: {request.requestedBy?.name?.trim() || "Unknown requester"}</AppText>
            <AppText variant="label">Tea weight (kg)</AppText>
            {editing ? (
              <TextInput accessibilityLabel="Tea weight in kilograms" keyboardType="decimal-pad"
                style={styles.input} value={weight} onChangeText={setWeight} editable={!saving} autoFocus />
            ) : <AppText>{request.teaWeightKg == null ? "Not recorded" : `${request.teaWeightKg} kg`}</AppText>}
            <AppText variant="label">{editing ? "Note (optional)" : "Notes"}</AppText>
            {editing ? (
              <TextInput
                accessibilityLabel="Request note"
                multiline
                style={[styles.input, styles.noteInput]}
                value={notes}
                onChangeText={setNotes}
                editable={!saving}
                textAlignVertical="top"
              />
            ) : <AppText>{request.notes?.trim() || "No notes provided."}</AppText>}
          </ScrollView>
          {request.status === "open" && (
            <>
              {cancelling && (
                <>
                  <AppText variant="label">Reason for cancellation</AppText>
                  <TextInput
                    accessibilityLabel="Reason for cancelling the collection request"
                    multiline
                    maxLength={1000}
                    style={[styles.input, styles.reasonInput]}
                    value={cancelReason}
                    onChangeText={(value) => { setCancelReason(value); setError(""); }}
                    editable={!cancellingRequest}
                    textAlignVertical="top"
                    autoFocus
                  />
                </>
              )}
              {error && <AppText accessibilityRole="alert">{error}</AppText>}
              {!cancelling && <AppButton
                title={editing ? "Save request" : "Edit request"}
                loading={saving}
                onPress={editing ? saveRequest : startEditing}
              />}
              {!editing && !cancelling && <AppButton
                title="Cancel request"
                variant="secondary"
                onPress={() => { setCancelling(true); setError(""); }}
              />}
              {cancelling && <>
                <AppButton title="Confirm cancellation" loading={cancellingRequest} disabled={!cancelReason.trim()} onPress={() => void cancelRequest()} />
                <AppButton title="Keep request" variant="secondary" disabled={cancellingRequest} onPress={() => { setCancelling(false); setCancelReason(""); setError(""); }} />
              </>}
            </>
          )}
          <AppButton title="Close" disabled={cancellingRequest || saving} onPress={close} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  input: { borderWidth: 1, borderColor: colors.border.light, borderRadius: 8, padding: spacing.sm },
  reasonInput: { minHeight: 88 },
  noteInput: { minHeight: 88 },
  overlay: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: spacing.md,
    backgroundColor: "rgba(0, 0, 0, 0.38)",
  },
  dialog: {
    width: "100%",
    maxWidth: 440,
    maxHeight: "85%",
    padding: spacing.lg,
    gap: spacing.md,
    borderRadius: 16,
    backgroundColor: colors.white,
  },
  details: {
    gap: spacing.sm,
  },
});
