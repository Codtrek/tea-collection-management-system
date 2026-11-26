import { useCallback, useState } from "react";
import { Linking, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useLocalSearchParams } from "expo-router";

import { EstateIcon, EstatePage, estateStyles as ui } from "@/components/estate-owner/EstatePage";
import { AppButton, AppText, OfflineBanner } from "@/components/ui";
import { colors } from "@/theme";
import { getOwnedEstates, type OwnedEstate } from "@/app/services/api/estate-owner.api";
import {
  getFactories,
  getMemberships,
  requestToJoin,
  type DirectoryFactory,
  type OwnerMembership,
} from "@/app/services/api/memberships.api";
import { getErrorMessages } from "@/app/services/api/client";
import { isNetworkError, useOwnerData } from "@/hooks/useOwnerData";
import { formatDay, joinState } from "@/utils/membershipStatus";

interface Directory {
  factories: DirectoryFactory[];
  estates: OwnedEstate[];
  memberships: OwnerMembership[];
}

const loadDirectory = async (): Promise<Directory> => {
  const [factories, estates, memberships] = await Promise.all([
    getFactories(),
    getOwnedEstates(),
    getMemberships(),
  ]);
  return { factories, estates, memberships };
};

const rupees = (value: number) =>
  value.toLocaleString("en-LK", { maximumFractionDigits: 2 });

/** Factory directory: active factories, and "Request to join" for one of the owner's estates. */
export default function FactoryDirectory() {
  const { estateId } = useLocalSearchParams<{ estateId?: string }>();
  const { data, savedAt, loading, offline, error, refresh, update } =
    useOwnerData("directory", loadDirectory);
  const [asking, setAsking] = useState<DirectoryFactory | null>(null);

  const estates = (data?.estates ?? []).filter(
    (estate) => !estateId || String(estate.id) === estateId,
  );
  const presetName = estateId ? estates[0]?.name : undefined;

  return (
    <EstatePage title="Factories">
      {offline && <OfflineBanner savedAt={data ? savedAt : undefined} retrying={loading} onRetry={refresh} />}
      <AppText variant="bodySmall" style={ui.muted}>
        {presetName
          ? `Choose a factory to supply with ${presetName}. The factory decides; you'll see its answer here and in Factory updates.`
          : "Factories on the platform. Ask one to take an estate; it decides, and you'll see its answer in Factory updates."}
      </AppText>

      {!!error && <AppText accessibilityRole="alert" style={styles.error}>{error}</AppText>}
      {!data && loading && <AppText>Loading factories…</AppText>}
      {data && data.factories.length === 0 && (
        <AppText variant="bodySmall" style={ui.muted}>No factories are open on the platform yet.</AppText>
      )}

      {data?.factories.map((factory) => (
        <FactoryCard
          key={factory.id}
          factory={factory}
          offline={offline}
          onAsk={() => setAsking(factory)}
        />
      ))}

      <JoinSheet
        factory={asking}
        estates={estates}
        memberships={data?.memberships ?? []}
        offline={offline}
        onClose={() => setAsking(null)}
        onAsked={(link) => {
          if (data) update({ ...data, memberships: [link, ...data.memberships] });
        }}
      />
    </EstatePage>
  );
}

function FactoryCard({ factory, offline, onAsk }: {
  factory: DirectoryFactory;
  offline: boolean;
  onAsk: () => void;
}) {
  const call = useCallback(() => {
    if (factory.contactPhone) void Linking.openURL(`tel:${factory.contactPhone}`).catch(() => undefined);
  }, [factory.contactPhone]);
  const email = useCallback(() => {
    if (factory.contactEmail) void Linking.openURL(`mailto:${factory.contactEmail}`).catch(() => undefined);
  }, [factory.contactEmail]);

  return (
    <View style={[ui.card, styles.card]} accessibilityLabel={`Factory ${factory.name}`}>
      <AppText variant="subHeading" style={ui.bold}>{factory.name}</AppText>
      {!!factory.area && (
        <View style={ui.row}>
          <EstateIcon name="location-outline" size={16} />
          <AppText variant="bodySmall" style={[ui.muted, ui.grow]}>{factory.area}</AppText>
        </View>
      )}
      {!!factory.contactPhone && (
        <Pressable accessibilityRole="link" accessibilityLabel={`Call ${factory.name}`} style={ui.row} onPress={call}>
          <EstateIcon name="call-outline" size={16} />
          <AppText variant="bodySmall" style={styles.link}>{factory.contactPhone}</AppText>
        </Pressable>
      )}
      {!!factory.contactEmail && (
        <Pressable accessibilityRole="link" accessibilityLabel={`Email ${factory.name}`} style={ui.row} onPress={email}>
          <EstateIcon name="mail-outline" size={16} />
          <AppText variant="bodySmall" style={styles.link}>{factory.contactEmail}</AppText>
        </Pressable>
      )}
      <View style={styles.rates}>
        <AppText variant="caption" style={ui.muted}>Current rates (Rs/kg)</AppText>
        {factory.rates ? (
          <AppText variant="bodySmall">
            Super {rupees(factory.rates.super)} · Normal {rupees(factory.rates.normal)}
            <AppText variant="caption" style={ui.muted}>{`  from ${formatDay(factory.rates.effectiveDate)}`}</AppText>
          </AppText>
        ) : (
          <AppText variant="bodySmall" style={ui.muted}>Not published yet</AppText>
        )}
      </View>
      {factory.acceptingNewSuppliers ? (
        <AppButton
          title="Request to join"
          onPress={onAsk}
          disabled={offline}
        />
      ) : (
        <AppButton title="Not taking new suppliers" disabled onPress={() => undefined} variant="secondary" />
      )}
      {factory.acceptingNewSuppliers && offline && (
        <AppText variant="caption" style={ui.muted}>Needs a connection.</AppText>
      )}
    </View>
  );
}

/** Pick which estate asks the factory. Each row says whether that estate can ask now. */
function JoinSheet({ factory, estates, memberships, offline, onClose, onAsked }: {
  factory: DirectoryFactory | null;
  estates: OwnedEstate[];
  memberships: OwnerMembership[];
  offline: boolean;
  onClose: () => void;
  onAsked: (link: OwnerMembership) => void;
}) {
  const [sending, setSending] = useState<number | null>(null);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  const close = () => {
    setMessage(null);
    onClose();
  };

  async function ask(estate: OwnedEstate) {
    if (!factory) return;
    setSending(estate.id);
    setMessage(null);
    try {
      const link = await requestToJoin(estate.id, factory.id);
      onAsked(link);
      setMessage({ ok: true, text: `Sent. ${factory.name} will decide on ${estate.name}.` });
    } catch (cause) {
      setMessage({
        ok: false,
        text: isNetworkError(cause)
          ? "No connection. Nothing was sent; try again when you're back online."
          : getErrorMessages(cause, "Could not send the request.").join("\n"),
      });
    } finally {
      setSending(null);
    }
  }

  return (
    <Modal visible={factory !== null} transparent animationType="fade" onRequestClose={close}>
      <View style={styles.overlay}>
        <View style={[ui.card, styles.sheet]} accessibilityViewIsModal>
          <AppText variant="subHeading" style={ui.bold}>Ask {factory?.name} to take an estate</AppText>
          <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
            {estates.length === 0 && (
              <AppText variant="bodySmall" style={ui.muted}>Add an estate first.</AppText>
            )}
            {factory && estates.map((estate) => {
              const state = joinState(memberships, estate.id, factory.id);
              return (
                <View key={estate.id} style={[ui.row, styles.estateRow]}>
                  <View style={ui.grow}>
                    <AppText variant="bodySmall" style={ui.bold}>{estate.name}</AppText>
                    {!!state.note && <AppText variant="caption" style={ui.muted}>{state.note}</AppText>}
                  </View>
                  <AppButton
                    title={sending === estate.id ? "Sending…" : "Ask"}
                    width="auto"
                    loading={sending === estate.id}
                    disabled={!state.canAsk || offline || sending !== null}
                    onPress={() => void ask(estate)}
                    style={styles.askButton}
                  />
                </View>
              );
            })}
          </ScrollView>
          {offline && <AppText variant="caption" style={ui.muted}>Needs a connection.</AppText>}
          {message && (
            <AppText accessibilityRole="alert" variant="bodySmall" style={message.ok ? styles.ok : styles.error}>
              {message.text}
            </AppText>
          )}
          <AppButton title="Close" variant="secondary" onPress={close} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  card: { gap: 8, padding: 14 },
  link: { color: colors.brandDark, fontWeight: "600" },
  rates: { gap: 2, paddingVertical: 4 },
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: "flex-end" },
  sheet: { gap: 12, padding: 18, width: "100%", maxWidth: 480, alignSelf: "center", borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  list: { maxHeight: 320 },
  listContent: { gap: 4 },
  estateRow: { paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border.light },
  askButton: { minWidth: 84 },
  ok: { color: colors.success },
  error: { color: colors.error },
});
