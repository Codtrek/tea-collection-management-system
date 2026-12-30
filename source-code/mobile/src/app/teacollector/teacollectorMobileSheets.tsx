import React, { useEffect, useState } from 'react';
import { Alert, Text, TextInput, ScrollView, Pressable,View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Sheet } from '@/components/ui/demo-teacollector-sheet';
import { DetailRow } from '@/components/ui/demo-teacollector-detail-row';
import { Chip } from '@/components/forms';
import { FormField as Field, FormInput as Input, FormSelect as Select } from '@/components/forms';
import { Btn } from '@/components/ui/demo-teacollector-button';
import { Pill } from '@/components/ui/demo-teacollector-pill';
import { STATUS_STYLE } from '@/theme/teacollector-statusStyle';
import { colors } from '@/theme/colors';
import { fonts } from '@/theme/fonts';
import ConfirmationWarning from '@/components/ui/demo-teacollector-confirmationWarning';
import * as ImagePicker from 'expo-image-picker';

const c = {
  forest: colors.primary,
  forestDeep: colors.text.primary,
  mist: colors.surface,
  amber: colors.warning,
  amberDeep: colors.warning,
  line: colors.border.light,
  ink: colors.text.primary,
  muted: colors.text.muted,
  sageDeep: colors.text.muted,
} as const;

const fontDisplay = { fontFamily: fonts.display };
const fontDefault = { fontFamily: fonts.default };

const teaWeight = (weight: number | null | undefined) => `${weight || 0} kg`;

const RECEIVING_OFFICERS = ["K. Abeysekera", "M. Rathnayake", "S. Weerasinghe", "T. Gunasekara"];
const PICKUP_REASONS = ["Estate not ready", "Road blocked", "Vehicle issue", "Other"];

export const FertDetailsSheet = ({
  open,
  request,
  onClose,
  onAccept,
  onLoad,
  onNavigate,
  onCancel,
}: any) => {
  const [showAcceptConfirmation, setShowAcceptConfirmation] = useState(false);

  if (!request) return null;
  return (
    <>
      <Sheet open={open && !showAcceptConfirmation} onClose={onClose}>
        <Text style={{
          fontFamily: fontDefault.fontFamily,
          fontWeight: 'bold',
          textTransform: 'uppercase',
          letterSpacing: 1.8,
          fontSize: 11,
          color: c.sageDeep,
        }}>
          Fertilizer Request {STATUS_STYLE[request.status]?.label || request.status}
        </Text>
        <Text style={{
          fontFamily: fontDisplay.fontFamily,
          fontWeight: '600',
          marginTop: 2,
          marginBottom: 12,
          fontSize: 20,
        }}>{request.estateName}</Text>
        <DetailRow k="Owner" v={request.owner} />
        <DetailRow k="Phone" v={request.phone} />
        <DetailRow k="Fertilizer Type" v={request.fertilizerType} />
        <DetailRow k="Quantity" v={`${request.quantity} kg`} />
        <DetailRow k="Requested" v={request.requestedAt} />
        {request.notes && <DetailRow k="Notes by Estate Owner" v={request.notes} />}
        <DetailRow k="Status" v={STATUS_STYLE[request.status]?.label || request.status} />
        {request.reason && <DetailRow k="Reason" v={request.reason} />}
        {request.note && <DetailRow k="Additional Note" v={request.note} />}
        {request.status === "pending" && (
          <View style={{ flexDirection: "row", gap: 10, marginTop: 16 }}>
            <View style={{ flex: 1 }}>
              <Btn variant="danger" block onPress={onCancel}>Cancel Request</Btn>
            </View>
            <View style={{ flex: 1 }}>
              <Btn variant="primary" block onPress={() => setShowAcceptConfirmation(true)}>
                Accept Request
              </Btn>
            </View>
          </View>
        )}
        {request.status === "confirmed" && (
          <View style={{ flexDirection: "row", gap: 10, marginTop: 16 }}>
            <View style={{ flex: 1 }}>
              <Btn variant="danger" block onPress={onCancel}>Cancel Request</Btn>
            </View>
            <View style={{ flex: 1 }}>
              <Btn variant="primary" block onPress={onLoad}>Load Fertilizer</Btn>
            </View>
          </View>
        )}
        {request.status === "loaded" && (
          <View style={{ flexDirection: "row", gap: 10, marginTop: 16 }}>
            <View style={{ flex: 1 }}>
              <Btn variant="danger" block onPress={onCancel}>Cancel</Btn>
            </View>
            <View style={{ flex: 1 }}>
              <Btn variant="primary" block onPress={onNavigate}>Navigate to Estate</Btn>
            </View>
          </View>
        )}
      </Sheet>
      <ConfirmationWarning
        visible={showAcceptConfirmation}
        title="Accept this fertilizer request?"
        message={`You are confirming the fertilizer request from ${request.estateName || "this estate"}.`}
        confirmLabel="Accept request"
        intent="success"
        onCancel={() => setShowAcceptConfirmation(false)}
        onConfirm={() => {
          setShowAcceptConfirmation(false);
          onClose();
          onAccept?.();
        }}
      />
    </>
  );
};

export const LoadFertSheet = ({ open, request, onClose, onConfirm }: any) => {
  if (!request) return null;
  return (
    <Sheet open={open} onClose={onClose}>
      <Text style={{
        fontFamily: fontDefault.fontFamily,
        fontWeight: 'bold',
        textTransform: 'uppercase',
        letterSpacing: 1.8,
        fontSize: 11,
        color: c.sageDeep,
      }}>
        Load Fertilizer
      </Text>
      <Text style={{
        fontFamily: fontDisplay.fontFamily,
        fontWeight: '600',
        marginTop: 2,
        marginBottom: 12,
        fontSize: 20,
      }}>{request.estateName}</Text>
      
      <View style={{
        borderRadius: 14,
        padding: 14,
        marginBottom: 14,
        backgroundColor: c.mist,
        borderWidth: 1,
        borderColor: c.line,
      }}>
        <DetailRow k="Fertilizer" v={request.fertilizerType} />
        <DetailRow k="Quantity" v={`${request.quantity} kg`} />
        <DetailRow k="Destination" v={request.estateName} />
      </View>

      <Btn variant="primary" block onPress={onConfirm}>
        Confirm Loaded
      </Btn>
    </Sheet>
  );
};

export const FertilizerNavigateSheet = ({ open, request, onClose, onDeliver }: any) => {
  if (!request) return null;
  return (
    <Sheet open={open} onClose={onClose}>
      <Text style={{
        fontFamily: fontDefault.fontFamily,
        fontWeight: 'bold',
        textTransform: 'uppercase',
        letterSpacing: 1.8,
        fontSize: 11,
        color: c.sageDeep,
      }}>
        Navigate to Estate
      </Text>
      <Text style={{
        fontFamily: fontDisplay.fontFamily,
        fontWeight: '600',
        marginTop: 2,
        marginBottom: 12,
        fontSize: 20,
      }}>{request.estateName}</Text>
      
      <View style={{
        height: 200,
        borderRadius: 14,
        padding: 16,
        marginBottom: 14,
        backgroundColor: "#E8F1E7",
        borderWidth: 1,
        borderColor: c.line,
        overflow: "hidden",
        justifyContent: "center",
        alignItems: "center",
      }}>
        <View style={{
          position: "absolute",
          width: "130%",
          height: 18,
          backgroundColor: "#FFFFFF",
          transform: [{ rotate: "-18deg" }],
        }} />
        <View style={{
          position: "absolute",
          width: "130%",
          height: 10,
          backgroundColor: "#D5E3D1",
          transform: [{ rotate: "32deg" }],
        }} />
        <View style={{
          width: 82,
          height: 82,
          borderRadius: 41,
          backgroundColor: "rgba(83, 207, 129, 0.2)",
          alignItems: "center",
          justifyContent: "center",
        }}>
          <Ionicons name="location" size={38} color={colors.primary} />
        </View>
        <Text style={{
          marginTop: 8,
          paddingHorizontal: 10,
          paddingVertical: 5,
          borderRadius: 12,
          overflow: "hidden",
          backgroundColor: colors.white,
          color: colors.text.primary,
          fontSize: 12,
          fontWeight: "600",
        }}>
          {request.estateName}
        </Text>
      </View>

      <View style={{
        borderRadius: 14,
        padding: 14,
        marginBottom: 14,
        backgroundColor: c.mist,
        borderWidth: 1,
        borderColor: c.line,
      }}>
        <DetailRow k="Fertilizer" v={request.fertilizerType} />
        <DetailRow k="Quantity" v={`${request.quantity} kg`} />
        {request.estimatedDistanceKm != null && (
          <DetailRow k="Estimated distance" v={`~${request.estimatedDistanceKm} km`} />
        )}
      </View>

      <Btn variant="primary" block onPress={onDeliver}>
        Deliver
      </Btn>
    </Sheet>
  );
};

export const PickupSheet = ({
  open,
  stop,
  onClose,
  onAccept,
  onDecline,
  busy = false,
}: any) => {
  const [showAcceptConfirmation, setShowAcceptConfirmation] = useState(false);

  if (!stop) return null;
  return (
    <>
      <Sheet open={open && !showAcceptConfirmation} onClose={onClose}>
        <Text style={{
          fontFamily: fontDefault.fontFamily,
          fontWeight: 'bold',
          textTransform: 'uppercase',
          letterSpacing: 1.8,
          fontSize: 11,
          color: c.sageDeep,
        }}>Pickup request</Text>
        <Text style={{
          fontFamily: fontDisplay.fontFamily,
          fontWeight: '600',
          marginTop: 2,
          marginBottom: 12,
          fontSize: 20,
        }}>{stop.name}</Text>

        <View style={{
          backgroundColor: colors.surface,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: colors.border.light,
          paddingHorizontal: 14,
          paddingVertical: 12,
          marginBottom: 16,
        }}>
          <DetailRow k="Owner" v={stop.owner} />
          <DetailRow k="Phone" v={stop.phone} />
          {(stop.location || stop.address) && (
            <DetailRow k="Location" v={stop.location || stop.address} />
          )}
          <DetailRow k="Estate-reported weight" v={teaWeight(stop.estimatedWeight)} />
          {stop.notes && <DetailRow k="Notes" v={stop.notes} />}
        </View>

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Btn variant="danger" block disabled={busy} onPress={onDecline}>Decline</Btn>
          </View>
          <View style={{ flex: 1 }}>
            <Btn
              variant="primary"
              block
              disabled={busy}
              loading={busy}
              onPress={() => setShowAcceptConfirmation(true)}
            >
              Accept Pickup
            </Btn>
          </View>
        </View>
      </Sheet>
      <ConfirmationWarning
        visible={showAcceptConfirmation}
        title="Accept this pickup?"
        message={`You are confirming the pickup request from ${stop.name}.`}
        confirmLabel="Accept pickup"
        intent="success"
        onCancel={() => setShowAcceptConfirmation(false)}
        onConfirm={() => {
          setShowAcceptConfirmation(false);
          onAccept();
        }}
      />
    </>
  );
};

export const DeclineSheet = ({
  open,
  onClose,
  onConfirm,
  requestLabel = "pickup",
  confirmationMessage = "This request will be declined and the estate owner will need to submit another request.",
  busy = false,
}: any) => {
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [showWarning, setShowWarning] = useState(false);
  const actionLabel = requestLabel === "pickup" ? "Decline pickup" : "Decline request";

  // Reset the form each time the sheet opens (state adjusted during render, not in an effect).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setReason(null);
      setNote('');
      setShowWarning(false);
    }
  }

  return (
    <>
      <Sheet open={open && !showWarning} onClose={onClose}>
        <Text style={{
          fontFamily: fontDisplay.fontFamily,
          fontWeight: '600',
          marginBottom: 4,
          fontSize: 20,
        }}>Decline {requestLabel}</Text>
        <Text style={{ fontSize: 15, marginBottom: 14, color: c.muted }}>Select a reason — this is required.</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {PICKUP_REASONS.map((r) => (
            <Chip
              key={r}
              active={reason === r}
              onPress={() => setReason(reason === r ? null : r)}
            >
              {r}
            </Chip>
          ))}
        </View>
        <Field label="Add a note (optional)">
          <TextInput
            style={{
              borderRadius: 14,
              borderWidth: 1.5,
              borderColor: colors.border.light,
              paddingHorizontal: 12,
              paddingVertical: 10,
              fontSize: 15,
              height: 64,
              textAlignVertical: 'top',
            }}
            multiline
            numberOfLines={3}
            placeholder="Anything the factory should know..."
            value={note}
            onChangeText={setNote}
          />
        </Field>
        <Btn
          variant="primary"
          block
          disabled={!reason || busy}
          loading={busy}
          onPress={() => setShowWarning(true)}
        >
          Confirm Decline
        </Btn>
      </Sheet>
      <ConfirmationWarning
        visible={showWarning}
        title={`Decline this ${requestLabel}?`}
        message={confirmationMessage}
        confirmLabel={actionLabel}
        onCancel={() => setShowWarning(false)}
        onConfirm={() => {
          if (!reason) return;
          setShowWarning(false);
          onConfirm(reason, note);
        }}
      />
    </>
  );
};

export const CancelPickupSheet = ({
  open,
  onBack,
  onConfirm,
  requestLabel = "pickup",
  busy = false,
}: any) => {
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [showWarning, setShowWarning] = useState(false);
  const actionLabel = requestLabel === "pickup"
    ? "Cancel pickup"
    : requestLabel === "fertilizer request"
      ? "Cancel request"
      : "Cancel delivery";

  // Reset the form each time the sheet opens (state adjusted during render, not in an effect).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setReason(null);
      setNote('');
      setShowWarning(false);
    }
  }

  return (
    <>
      <Sheet open={open && !showWarning} onClose={onBack}>
        <Text style={{
          fontFamily: fontDisplay.fontFamily,
          fontWeight: '600',
          marginBottom: 4,
          fontSize: 20,
        }}>Cancel {requestLabel}</Text>
        <Text style={{ fontSize: 15, marginBottom: 14, color: c.muted }}>
          Select a reason — this is required.
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
          {PICKUP_REASONS.map((pickupReason) => (
            <Chip
              key={pickupReason}
              active={reason === pickupReason}
              onPress={() => setReason(reason === pickupReason ? null : pickupReason)}
            >
              {pickupReason}
            </Chip>
          ))}
        </View>
        <Field label="Add a note (optional)">
          <TextInput
            style={{
              borderRadius: 14,
              borderWidth: 1.5,
              borderColor: colors.border.light,
              paddingHorizontal: 12,
              paddingVertical: 10,
              fontSize: 15,
              height: 64,
              textAlignVertical: 'top',
            }}
            multiline
            numberOfLines={3}
            placeholder="Anything the factory should know..."
            value={note}
            onChangeText={setNote}
          />
        </Field>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Btn
              variant="danger"
              block
              disabled={!reason || busy}
              loading={busy}
              onPress={() => setShowWarning(true)}
            >
              Confirm Cancel
            </Btn>
          </View>
          <View style={{ flex: 1 }}>
            <Btn variant="ghost" block onPress={onBack}>Back</Btn>
          </View>
        </View>
      </Sheet>
      <ConfirmationWarning
        visible={showWarning}
        title={`Cancel this ${requestLabel}?`}
        message={`This ${requestLabel} will be cancelled. This action cannot be undone.`}
        confirmLabel={actionLabel}
        onCancel={() => setShowWarning(false)}
        onConfirm={() => {
          if (!reason) return;
          setShowWarning(false);
          onConfirm(reason, note);
        }}
      />
    </>
  );
};

export const BatchCancelRequestsSheet = ({
  open,
  requestCount,
  onClose,
  onConfirm,
  requestLabel = "pickup request",
}: any) => {
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [showWarning, setShowWarning] = useState(false);
  const pluralRequestLabel = `${requestLabel}${requestCount === 1 ? '' : 's'}`;

  // Reset the form each time the sheet opens (state adjusted during render, not in an effect).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setReason(null);
      setNote('');
      setShowWarning(false);
    }
  }

  return (
    <>
      <Sheet open={open && !showWarning} onClose={onClose}>
        <Text style={{
          fontFamily: fontDisplay.fontFamily,
          fontWeight: '600',
          marginBottom: 4,
          fontSize: 20,
        }}>Cancel selected {pluralRequestLabel}</Text>
        <Text style={{ fontSize: 15, marginBottom: 14, color: c.muted }}>
          This will cancel {requestCount} selected {pluralRequestLabel}. Select a reason.
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
          {PICKUP_REASONS.map((pickupReason) => (
            <Chip
              key={pickupReason}
              active={reason === pickupReason}
              onPress={() => setReason(reason === pickupReason ? null : pickupReason)}
            >
              {pickupReason}
            </Chip>
          ))}
        </View>
        <Field label="Add a note (optional)">
          <TextInput
            style={{
              borderRadius: 14,
              borderWidth: 1.5,
              borderColor: colors.border.light,
              paddingHorizontal: 12,
              paddingVertical: 10,
              fontSize: 15,
              height: 64,
              textAlignVertical: 'top',
            }}
            multiline
            numberOfLines={3}
            placeholder="Anything the factory or owners should know..."
            value={note}
            onChangeText={setNote}
          />
        </Field>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Btn variant="danger" block disabled={!reason} onPress={() => setShowWarning(true)}>
              Confirm Cancel
            </Btn>
          </View>
          <View style={{ flex: 1 }}>
            <Btn variant="ghost" block onPress={onClose}>Back</Btn>
          </View>
        </View>
      </Sheet>
      <ConfirmationWarning
        visible={showWarning}
        title={`Cancel ${requestCount} ${pluralRequestLabel}?`}
        message={`These ${pluralRequestLabel} will be cancelled. This action cannot be undone.`}
        confirmLabel="Cancel requests"
        onCancel={() => setShowWarning(false)}
        onConfirm={() => {
          if (!reason) return;
          setShowWarning(false);
          onConfirm(reason, note);
        }}
      />
    </>
  );
};

export const ArrivedSheet = ({ open, stop, onClose, onStartCollection, onCall, onCancelPickup }: any) => {
  if (!stop) return null;
  return (
    <Sheet open={open} onClose={onClose}>
      <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: 10, marginBottom: 10 }}>
        <View style={{ flex: 1, minHeight: 52, justifyContent: 'space-between' }}>
          <Text style={{
            fontFamily: fontDefault.fontFamily,
            fontWeight: 'bold',
            textTransform: 'uppercase',
            letterSpacing: 1.8,
            fontSize: 11,
            color: c.sageDeep,
          }}>Arrived at estate</Text>
          <Text style={{
            fontFamily: fontDisplay.fontFamily,
            fontWeight: '600',
            fontSize: 20,
          }}>{stop.name}</Text>
        </View>
        <Btn variant="forest" onPress={onCall} style={{ minWidth: 92, height: 52 }}>📞 Call</Btn>
      </View>

      <View style={{
        borderRadius: 14,
        padding: 14,
        marginBottom: 14,
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.border.light,
      }}>
        <Text style={{
          fontWeight: '600',
          fontSize: 15,
          marginBottom: 8,
          color: c.forestDeep,
        }}>Tea Collection</Text>
        <DetailRow k="Owner" v={stop.owner} />
        <DetailRow k="Phone" v={stop.phone} />
        {(stop.location || stop.address) && (
          <DetailRow k="Location" v={stop.location || stop.address} />
        )}
        <DetailRow k="Estate-reported weight" v={teaWeight(stop.estimatedWeight)} />
      </View>

      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <Btn variant="danger" block onPress={onCancelPickup}>Cancel Pickup</Btn>
        </View>
        <View style={{ flex: 1 }}>
          <Btn variant="primary" block onPress={onStartCollection}>Start Collection</Btn>
        </View>
      </View>
    </Sheet>
  );
};

export const CollectSheet = ({ open, stop, onClose, onBack, onSubmit }: any) => {
  const [weight, setWeight] = useState("");
  const [photoUri, setPhotoUri] = useState<string>();
  const [remark, setRemark] = useState('');
  
  // Reset the form when a different stop is shown (state adjusted during render, not in an effect).
  const [shownStopId, setShownStopId] = useState(stop?.id);
  if (stop?.id !== shownStopId) {
    setShownStopId(stop?.id);
    if (stop) {
      setWeight("");
      setPhotoUri(undefined);
      setRemark('');
    }
  }

  const addPhoto = async () => {
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          "Camera permission required",
          "Allow camera access to capture the tea-weight photo.",
        );
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        quality: 0.7,
      });
      if (!result.canceled && result.assets[0]?.uri) {
        setPhotoUri(result.assets[0].uri);
      }
    } catch (error: unknown) {
      Alert.alert(
        "Could not capture photo",
        error instanceof Error && error.message
          ? error.message
          : "Try opening the camera again before submitting the collection.",
      );
    }
  };

  if (!stop) return null;

  return (
    <Sheet open={open} onClose={onClose}>
      <Text style={{
        fontFamily: fontDefault.fontFamily,
        fontWeight: 'bold',
        textTransform: 'uppercase',
        letterSpacing: 1.8,
        fontSize: 11,
        color: c.sageDeep,
      }}>{stop.name}</Text>
      <Text style={{
        fontFamily: fontDisplay.fontFamily,
        fontWeight: '600',
        marginTop: 2,
        marginBottom: 12,
        fontSize: 20,
      }}>Log Tea Collection</Text>

      <Field label="Total tea weight (kg)">
        <Input
          value={weight}
          onChangeText={setWeight}
          keyboardType="decimal-pad"
          placeholder="Enter the full measured weight"
          placeholderTextColor={c.muted}
        />
      </Field>

      <Btn variant="ghost" block style={{ marginBottom: 14 }} onPress={addPhoto}>
        {photoUri ? "Tea weight photo added" : "Add Tea Weight Photo"}
      </Btn>
      
      <Field label="Remarks (optional)">
        <TextInput 
          style={{
            borderRadius: 14,
            borderWidth: 1.5,
            borderColor: c.line,
            paddingHorizontal: 12,
            paddingVertical: 10,
            fontSize: 15,
            height: 64,
            textAlignVertical: 'top',
          }}
          multiline
          numberOfLines={3}
          placeholder="Leaf quality, moisture, anything unusual..."
          value={remark}
          onChangeText={setRemark}
        />
      </Field>
      
      <View style={{
        borderRadius: 14,
        paddingHorizontal: 14,
        paddingVertical: 12,
        marginBottom: 16,
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        backgroundColor: "#F3EFE2",
      }}>
        <Text style={{
          fontWeight: '600',
          fontSize: 12,
          color: c.muted,
        }}>Estate Owner Confirmation</Text>
        <Pill status="waiting" />
      </View>
      
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Btn variant="ghost" block onPress={onBack}>Back</Btn>
        </View>
        <View style={{ flex: 1 }}>
          <Btn
            variant="primary"
            block
            onPress={() => onSubmit({ weight, photoUri, remark })}
          >
            Submit Collection
          </Btn>
        </View>
      </View>
    </Sheet>
  );
};

type ConfirmSheetProps = {
  open: boolean;
  weight: number;
  busy?: boolean;
  stop?: {
    name: string;
    estimatedWeight?: number;
  } | null;
  onBack: () => void;
  onClose: () => void;
};

export const ConfirmSheet = ({
  open,
  weight,
  stop,
  busy = false,
  onBack,
  onClose,
}: ConfirmSheetProps) => {
  return (
    <Sheet open={open} onClose={onClose}>
      <Text style={{
        fontFamily: fontDisplay.fontFamily,
        fontWeight: '600',
        marginBottom: 4,
        fontSize: 20,
      }}>Estate Weight Confirmation</Text>
      {stop?.name ? (
        <Text style={{ fontSize: 14, fontWeight: '600', color: c.sageDeep }}>
          {stop.name}
        </Text>
      ) : null}
      
      <View style={{ flexDirection: 'row', gap: 10, paddingVertical: 16 }}>
        {[
          { title: "Estate-reported", value: stop?.estimatedWeight || 0 },
          { title: "Collector measured", value: weight || 0 },
        ].map((item) => (
          <View
            key={item.title}
            style={{
              flex: 1,
              padding: 12,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: c.line,
              backgroundColor: c.mist,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: '700', color: c.forestDeep, marginBottom: 10 }}>
              {item.title}
            </Text>
            <Text style={{ fontSize: 16, fontWeight: '700', color: c.ink }}>
              {item.value.toFixed(1)} kg
            </Text>
          </View>
        ))}
      </View>

      <View style={{ paddingBottom: 8 }}>
        <Text style={{
          textAlign: 'center',
          fontSize: 15,
          color: c.muted,
        }}>
          This stop moves to Tea Loaded — you can head to the factory once you’ve picked up everything on your list.
        </Text>
      </View>

      <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
        <View style={{ flex: 1 }}>
          <Btn variant="ghost" block onPress={onBack}>Back</Btn>
        </View>
        <View style={{ flex: 1 }}>
          <Btn
            variant="primary"
            block
            disabled={busy}
            loading={busy}
            onPress={onClose}
          >
            Owner confirms &amp; continue
          </Btn>
        </View>
      </View>
    </Sheet>
  );
};

export const FactoryMapSheet = ({ open, stopCount, totalWeight, onClose, onArrived }: any) => {
  return (
    <Sheet open={open} onClose={onClose}>
      <Text style={{
        fontFamily: fontDefault.fontFamily,
        fontWeight: 'bold',
        textTransform: 'uppercase',
        letterSpacing: 1.8,
        fontSize: 11,
        color: c.sageDeep,
      }}>
        {stopCount} stop{stopCount > 1 ? "s" : ""} loaded · {totalWeight} kg
      </Text>
      <Text style={{
        fontFamily: fontDisplay.fontFamily,
        fontWeight: '600',
        marginTop: 2,
        marginBottom: 12,
        fontSize: 20,
      }}>Route to Kotmale MPT Factory</Text>

      <View style={{
        borderRadius: 16,
        overflow: 'hidden',
        marginBottom: 16,
        height: 200,
        backgroundColor: "#EAE5D5",
        borderWidth: 1,
        borderColor: c.line,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
        <Text style={{ color: c.muted, fontSize: 15 }}>Map View</Text>
        <View style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          marginTop: 8,
          paddingHorizontal: 10,
          paddingVertical: 4,
          borderRadius: 20,
          backgroundColor: 'rgba(253,251,245,0.92)',
        }}>
          <Ionicons name="locate-outline" size={12} color={c.forest} />
          <Text style={{ fontWeight: '600', fontSize: 12, color: c.forest }}>Live location</Text>
        </View>
      </View>

      <View style={{ flexDirection: 'row', gap: 10, marginBottom: 16 }}>
        <View style={{
          flex: 1,
          borderRadius: 16,
          padding: 14,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          backgroundColor: c.mist,
          borderWidth: 1,
          borderColor: c.line,
        }}>
          <Ionicons name="map-outline" size={17} color={c.forest} />
          <View>
            <Text style={{
              fontFamily: fontDisplay.fontFamily,
              fontWeight: 'bold',
              fontSize: 16,
              color: c.forestDeep,
            }}>8.4 km</Text>
            <Text style={{ fontSize: 12, color: c.muted }}>Distance</Text>
          </View>
        </View>
        <View style={{
          flex: 1,
          borderRadius: 16,
          padding: 14,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          backgroundColor: c.mist,
          borderWidth: 1,
          borderColor: c.line,
        }}>
          <Ionicons name="time-outline" size={17} color={c.forest} />
          <View>
            <Text style={{
              fontFamily: fontDisplay.fontFamily,
              fontWeight: 'bold',
              fontSize: 16,
              color: c.forestDeep,
            }}>18 min</Text>
            <Text style={{ fontSize: 12, color: c.muted }}>Est. arrival</Text>
          </View>
        </View>
      </View>

      <Btn variant="ghost" block style={{ marginBottom: 10 }}>
        Open Turn-by-Turn in Google Maps
      </Btn>
      <Btn variant="primary" block onPress={onArrived}>I’ve Reached the Factory</Btn>
    </Sheet>
  );
};

export const DeliverySheet = ({ open, stops, officer, setOfficer, onClose, onBack, onSubmit }: any) => {
  const estimatedTotal = stops.reduce((sum: number, s: any) => sum + (s.estimatedWeight || 0), 0);
  const total = stops.reduce((sum: number, s: any) => sum + (s.actualWeight || 0), 0);
  return (
    <Sheet open={open} onClose={onClose}>
      <Text style={{
        fontFamily: fontDefault.fontFamily,
        fontWeight: 'bold',
        textTransform: 'uppercase',
        letterSpacing: 1.8,
        fontSize: 11,
        color: c.sageDeep,
      }}>Kotmale MPT Factory</Text>
      <Text style={{
        fontFamily: fontDisplay.fontFamily,
        fontWeight: '600',
        marginTop: 2,
        marginBottom: 12,
        fontSize: 20,
      }}>Submit Collection</Text>

      <Field label="Tea from these estates">
        <ScrollView horizontal showsHorizontalScrollIndicator>
          <View style={{
            borderRadius: 16,
            padding: 12,
            backgroundColor: c.mist,
            borderWidth: 1,
            borderColor: c.line,
          }}>
            <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: c.line, paddingBottom: 8 }}>
              {[
                { label: "Factory", width: 150 },
                { label: "Estate", width: 150 },
                { label: "Estate-reported weight", width: 150 },
                { label: "Collector-measured weight", width: 175 },
                { label: "Difference", width: 120 },
              ].map((column) => (
                <Text
                  key={column.label}
                  style={{ width: column.width, paddingHorizontal: 4, fontSize: 12, fontWeight: '700', color: c.forestDeep }}
                >
                  {column.label}
                </Text>
              ))}
            </View>
            {stops.map((s: any, index: number) => (
              <View
                key={s.id}
                style={{
                  flexDirection: 'row',
                  paddingVertical: 9,
                  borderBottomWidth: index === stops.length - 1 ? 0 : 1,
                  borderBottomColor: c.line,
                }}
              >
                {(() => {
                  const estimatedWeight = s.estimatedWeight || 0;
                  const actualWeight = s.actualWeight || 0;
                  const difference = Math.round((actualWeight - estimatedWeight) * 10) / 10;
                  const cells = [
                    { value: "Kotmale MPT Factory", width: 150, color: c.ink },
                    { value: s.name, width: 150, color: c.ink },
                    { value: `${estimatedWeight.toFixed(1)} kg`, width: 150, color: c.forest },
                    { value: `${actualWeight.toFixed(1)} kg`, width: 175, color: c.forest },
                    {
                      value: `${difference > 0 ? "+" : ""}${difference.toFixed(1)} kg`,
                      width: 120,
                      color: difference === 0 ? c.forest : colors.error,
                    },
                  ];

                  return cells.map((cell, cellIndex) => (
                  <Text
                    key={`${s.id}-${cellIndex}`}
                    style={{
                      width: cell.width,
                      paddingHorizontal: 4,
                      fontSize: 13,
                      color: cell.color,
                      fontWeight: cellIndex === 4 ? '700' : '400',
                    }}
                  >
                    {cell.value}
                  </Text>
                  ));
                })()}
              </View>
            ))}
          </View>
        </ScrollView>
      </Field>

      <DetailRow k="Total collection weight" v={`${total} kg`} />
      <DetailRow k="Estate-reported total" v={`${estimatedTotal} kg`} />

      <View style={{ marginTop: 14 }}>
        <Field label="Receiving officer">
          <Select
            value={officer}
            onChange={setOfficer}
            placeholder="Select receiving officer"
            options={RECEIVING_OFFICERS}
          />
        </Field>
      </View>

      <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
        <View style={{ flex: 1 }}>
          <Btn variant="ghost" block onPress={onBack}>Back</Btn>
        </View>
        <View style={{ flex: 1 }}>
          <Btn variant="primary" block disabled={!officer} onPress={() => onSubmit(total)}>
            Submit to Factory
          </Btn>
        </View>
      </View>
      {!officer && (
        <Text style={{
          fontSize: 12,
          textAlign: 'center',
          marginTop: 8,
          color: c.muted,
        }}>Select a receiving officer to continue</Text>
      )}
    </Sheet>
  );
};

export const RegisterSheet = ({ open, onClose }: any) => {
  return (
    <Sheet open={open} onClose={onClose}>
      <Text style={{
        fontFamily: fontDisplay.fontFamily,
        fontWeight: '600',
        marginBottom: 4,
        fontSize: 20,
      }}>Register New Estate</Text>
      <Text style={{ fontSize: 15, marginBottom: 12, color: c.muted }}>For unregistered owners offering tea today.</Text>
      
      <Field label="Estate name"><Input placeholder="e.g. Sunhill Estate" /></Field>
      <Field label="Owner name"><Input placeholder="Full name" /></Field>
      <Field label="Phone"><Input placeholder="07X XXX XXXX" keyboardType="phone-pad" /></Field>
      <Field label="Address"><Input placeholder="Village, district" /></Field>
      <Field label="GPS location"><Input value="📍 Auto-captured" editable={false} style={{ color: c.muted }} /></Field>
      <Field label="Bank details (optional)"><Input placeholder="Bank, branch, account no." /></Field>
      <Field label="BR number (optional)"><Input placeholder="Business registration no." /></Field>
      
      <Btn variant="primary" block onPress={onClose}>Submit for Factory Approval</Btn>
    </Sheet>
  );
};

type RegisteredEstate = {
  id: number;
  name: string;
  owner: string;
  phone: string;
  location: string;
  gps?: string;
};

type ManualRequestValues = {
  estate: RegisteredEstate;
  estimatedWeight: number;
  pickupDate: Date;
  reason: string;
};

const dateAtMidnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

const formatRequestDate = (date: Date) =>
  date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });

export const ManualCollectionRequestSheet = ({
  open,
  estates,
  onClose,
  onSubmit,
}: {
  open: boolean;
  estates: RegisteredEstate[];
  onClose: () => void;
  onSubmit: (values: ManualRequestValues) => void;
}) => {
  const [selectedEstate, setSelectedEstate] = useState<RegisteredEstate | null>(null);
  const [estateListOpen, setEstateListOpen] = useState(false);
  const [estimatedWeight, setEstimatedWeight] = useState('');
  const [pickupDate, setPickupDate] = useState<Date | null>(null);
  const [visibleMonth, setVisibleMonth] = useState(() => {
    const tomorrow = dateAtMidnight(new Date());
    tomorrow.setDate(tomorrow.getDate() + 1);
    return new Date(tomorrow.getFullYear(), tomorrow.getMonth(), 1);
  });
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const today = dateAtMidnight(new Date());
  const firstWeekday = (new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), 1).getDay() + 6) % 7;
  const daysInMonth = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 0).getDate();
  const calendarCells: (number | null)[] = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, index) => index + 1),
  ];
  const earliestDate = new Date(today);
  earliestDate.setDate(earliestDate.getDate() + 1);
  const previousMonth = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() - 1, 1);
  const previousMonthDisabled = previousMonth < new Date(earliestDate.getFullYear(), earliestDate.getMonth(), 1);

  const createRequest = () => {
    const weight = Number(estimatedWeight);
    if (!selectedEstate || !Number.isFinite(weight) || weight <= 0 || !pickupDate || pickupDate <= today || !reason.trim()) {
      setError('Select an owner, enter a valid weight, choose a future date, and provide a reason.');
      return;
    }

    onSubmit({ estate: selectedEstate, estimatedWeight: weight, pickupDate, reason: reason.trim() });
    setSelectedEstate(null);
    setEstateListOpen(false);
    setEstimatedWeight('');
    setPickupDate(null);
    setReason('');
    setError('');
  };

  return (
    <Sheet open={open} onClose={onClose}>
      <Text style={{
        fontFamily: fontDisplay.fontFamily,
        fontWeight: '600',
        marginBottom: 4,
        fontSize: 20,
      }}>Create Manual Collection Request</Text>
      <Text style={{ fontSize: 14, marginBottom: 16, color: c.muted }}>
        Record a collection arranged by phone with an estate owner.
      </Text>

      <Field label="Tea estate owner">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Choose a registered tea estate owner"
          onPress={() => setEstateListOpen((isOpen) => !isOpen)}
          style={{
            minHeight: 46,
            borderRadius: 14,
            borderWidth: 1.5,
            borderColor: c.line,
            backgroundColor: colors.background,
            paddingHorizontal: 12,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <Text style={{ fontSize: 15, color: selectedEstate ? c.ink : c.muted }}>
            {selectedEstate ? `${selectedEstate.owner} · ${selectedEstate.name}` : 'Select registered owner'}
          </Text>
          <Ionicons name={estateListOpen ? 'chevron-up' : 'chevron-down'} size={18} color={c.muted} />
        </Pressable>
        {estateListOpen && (
          <View style={{
            marginTop: 6,
            borderWidth: 1,
            borderColor: c.line,
            borderRadius: 12,
            overflow: 'hidden',
          }}>
            {estates.map((estate, index) => (
              <Pressable
                key={estate.id}
                onPress={() => {
                  setSelectedEstate(estate);
                  setEstateListOpen(false);
                  setError('');
                }}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  borderBottomWidth: index === estates.length - 1 ? 0 : 1,
                  borderBottomColor: c.line,
                  backgroundColor: colors.background,
                }}
              >
                <Text style={{ fontSize: 14, fontWeight: '600', color: c.ink }}>{estate.owner}</Text>
                <Text style={{ fontSize: 12, color: c.muted }}>{estate.name}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </Field>

      <Field label="Estimated tea weight (kg)">
        <Input
          value={estimatedWeight}
          onChangeText={setEstimatedWeight}
          keyboardType="decimal-pad"
          placeholder="Weight reported by the owner"
          placeholderTextColor={c.muted}
        />
      </Field>

      <Field label="Collection date (future dates only)">
        <Btn variant="secondary" block onPress={() => setCalendarOpen((isOpen) => !isOpen)}>
          {pickupDate ? formatRequestDate(pickupDate) : 'Choose a future date'}
        </Btn>
        {calendarOpen && (
          <View style={{
            marginTop: 8,
            padding: 12,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: c.line,
            backgroundColor: colors.background,
          }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Previous month"
                disabled={previousMonthDisabled}
                onPress={() => setVisibleMonth(previousMonth)}
                style={{ padding: 6, opacity: previousMonthDisabled ? 0.35 : 1 }}
              >
                <Ionicons name="chevron-back" size={18} color={c.ink} />
              </Pressable>
              <Text style={{ fontWeight: '700', color: c.ink }}>
                {visibleMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Next month"
                onPress={() => setVisibleMonth(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 1))}
                style={{ padding: 6 }}
              >
                <Ionicons name="chevron-forward" size={18} color={c.ink} />
              </Pressable>
            </View>
            <View style={{ flexDirection: 'row' }}>
              {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, index) => (
                <Text key={`${day}-${index}`} style={{ flex: 1, textAlign: 'center', paddingVertical: 6, color: c.muted, fontSize: 12 }}>
                  {day}
                </Text>
              ))}
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {calendarCells.map((day, index) => {
                if (day === null) {
                  return <View key={`empty-${index}`} style={{ width: '14.2857%', height: 38 }} />;
                }
                const date = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), day);
                const disabled = date <= today;
                const selected = pickupDate?.getTime() === date.getTime();
                return (
                  <Pressable
                    key={day}
                    accessibilityRole="button"
                    accessibilityLabel={formatRequestDate(date)}
                    accessibilityState={{ disabled, selected }}
                    disabled={disabled}
                    onPress={() => {
                      setPickupDate(date);
                      setCalendarOpen(false);
                      setError('');
                    }}
                    style={{
                      width: '14.2857%',
                      height: 38,
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: 19,
                      backgroundColor: selected ? c.forest : 'transparent',
                      opacity: disabled ? 0.35 : 1,
                    }}
                  >
                    <Text style={{ color: selected ? colors.white : c.ink, fontWeight: selected ? '700' : '400' }}>
                      {day}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}
      </Field>

      <Field label="Reason for creating this request">
        <TextInput
          value={reason}
          onChangeText={setReason}
          placeholder="Why was the request made by phone?"
          placeholderTextColor={c.muted}
          multiline
          textAlignVertical="top"
          style={{
            borderRadius: 14,
            borderWidth: 1.5,
            borderColor: c.line,
            paddingHorizontal: 12,
            paddingVertical: 10,
            fontSize: 15,
            minHeight: 76,
            color: c.ink,
          }}
        />
      </Field>

      {error ? <Text style={{ color: colors.error, fontSize: 13, marginBottom: 12 }}>{error}</Text> : null}
      <Btn variant="primary" block onPress={createRequest}>Create Request</Btn>
      <Btn variant="ghost" block style={{ marginTop: 8 }} onPress={onClose}>Cancel</Btn>
    </Sheet>
  );
};
