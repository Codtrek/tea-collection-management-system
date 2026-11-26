import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";

import { EstateAvatarWithDetails } from "@/components/estate";
import { CollectionRecordsList } from "@/components/collection-request/CollectionRecordsList";
import { CollectionRequestFormModal } from "@/components/collection-request/CollectionRequestFormModal";
import { useEstateStore } from "@/store/estateStore";
import { useCollectionRequest } from "@/hooks/useCollectionRequest";
import { useOwnerOverview } from "@/hooks/useOwnerOverview";
import { isNetworkError } from "@/hooks/useOwnerData";
import { createCollectionRequest } from "@/app/services/api/collection-request.api";
import { getErrorMessages } from "@/app/services/api/client";
import { approvedFactories } from "@/utils/membershipStatus";
import { teaGardenImage } from "@/data/estateOwnerEstates";
import { AppButton, AppText, Dropdown, OfflineBanner, Screen, Stat } from "@/components/ui";
import { colors, spacing } from "@/theme";

export default function CollectionRequest() {
  const estateProfiles = useEstateStore((state) => state.estates);
  const { estateId: estateIdParam } =
    useLocalSearchParams<{ estateId?: string }>();
  const overview = useOwnerOverview();
  const memberships = overview.data?.memberships ?? [];
  // only estates a factory has approved can request collection
  const linkedEstates = (overview.data?.estates ?? []).filter(
    (item) => approvedFactories(memberships, item.id).length > 0,
  );
  const [chosenEstateId, setChosenEstateId] = useState(estateIdParam);
  const owned =
    linkedEstates.find((item) => String(item.id) === chosenEstateId) ??
    linkedEstates[0];
  const local = estateProfiles.find((profile) => profile.id === String(owned?.id));
  const collectors = owned ? approvedFactories(memberships, owned.id) : [];
  const availableFactories = collectors.map(({ id, name }) => ({ label: name, value: String(id) }));
  const [sending, setSending] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const {
    factory,
    setFactory,
    collectionRecords,
    isAddRecordVisible,
    editingRecordId,
    pluckerName,
    setPluckerName,
    weight,
    setWeight,
    formError,
    totalWeight,
    closeAddRecord,
    openAddRecord,
    openEditRecord,
    handleAddRecord,
    handleSaveRecord,
    handleDeleteRecord,
  } = useCollectionRequest();

  // with one approved factory there is nothing to choose
  const factoryId = collectors.length === 1
    ? collectors[0].id
    : collectors.find((item) => String(item.id) === factory)?.id;

  const handleRequestPickup = async () => {
    if (!owned) return;
    if (!factoryId) {
      setSubmitError("Choose which factory should collect.");
      return;
    }
    if (totalWeight <= 0) {
      setSubmitError("Add at least one collection record.");
      return;
    }
    setSending(true);
    setSubmitError("");
    try {
      await createCollectionRequest({
        estateId: owned.id,
        factoryId,
        teaWeightKg: Math.round(totalWeight * 100) / 100,
      });
      router.replace({
        pathname: "/(estate-owner)/estate/[estateId]",
        params: { estateId: String(owned.id) },
      });
    } catch (cause) {
      setSubmitError(
        isNetworkError(cause)
          ? "No connection. Nothing was sent; try again when you're back online."
          : getErrorMessages(cause, "Could not request collection.").join("\n"),
      );
    } finally {
      setSending(false);
    }
  };

  if (!owned) {
    return (
      <Screen scroll pageTitle="Collection Request">
        {overview.offline && <OfflineBanner savedAt={overview.data ? overview.savedAt : undefined} retrying={overview.loading} onRetry={overview.refresh} />}
        {!!overview.error && <AppText accessibilityRole="alert" style={styles.error}>{overview.error}</AppText>}
        {!overview.data && overview.loading ? (
          <AppText>Loading your estates…</AppText>
        ) : overview.data ? (
          <View style={styles.empty}>
            <AppText variant="subHeading">No estate can request collection yet</AppText>
            <AppText variant="bodySmall" style={styles.muted}>
              A factory has to approve an estate first. Ask one from the factory directory.
            </AppText>
            <AppButton title="Find a factory" onPress={() => router.push("/(estate-owner)/factories")} />
          </View>
        ) : null}
      </Screen>
    );
  }

  return (
    <Screen
      scroll
      pageTitle="Collection Request"
    >
      <View style={styles.content}>
        <View>
          {/* <View style={styles.title}>
            <AppText variant="subHeading">Collection Request</AppText>
          </View> */}

          {overview.offline && <OfflineBanner savedAt={overview.savedAt} retrying={overview.loading} onRetry={overview.refresh} />}

          {linkedEstates.length > 1 && (
            <View style={styles.factory}>
              <AppText variant="bodySmall">Estate</AppText>
              <Dropdown
                accessibilityLabel="Select estate"
                options={linkedEstates.map((item) => ({ label: item.name, value: String(item.id) }))}
                onChange={(value) => { setChosenEstateId(value); setFactory(undefined); }}
                value={String(owned.id)}
              />
            </View>
          )}

          <EstateAvatarWithDetails
            name={owned.name}
            address={owned.location}
            area={owned.areaAcres ? `${Number(owned.areaAcres)} acres` : local ? `${local.areaAcres} acres` : ""}
            image={local?.imageSrc || teaGardenImage}
            size={52}
          />

          <View style={styles.requestFactoryAndDate}>
            <View style={styles.factory}>
              <AppText variant="bodySmall">Factory</AppText>
              {collectors.length === 1 ? (
                <AppText variant="body" accessibilityLabel={`Collected by ${collectors[0].name}`}>
                  Collected by {collectors[0].name}
                </AppText>
              ) : (
                <Dropdown
                  accessibilityLabel="Select factory"
                  options={availableFactories}
                  onChange={setFactory}
                  placeholder="Select a factory"
                  value={factory}
                />
              )}
            </View>

            {/* <View style={styles.date}>
              <AppText style={styles.fieldLabel}>Date</AppText>
              <AppText variant="body">{new Date().toLocaleDateString()}</AppText>
            </View> */}
          </View>

          <View style={styles.stats}>
            <Stat stat="Weight" value={`${totalWeight} kg`} />
            <Stat stat="Pluckers" value={String(collectionRecords.length)} />
          </View>

          <CollectionRecordsList
            records={collectionRecords}
            onEditRecord={openEditRecord}
          />
        </View>

        <View style={styles.actions}>
          <AppButton
            title="+ Add record"
            variant="secondary"
            width="half"
            onPress={openAddRecord}
          />
          <AppButton
            title="Request pickup"
            variant="primary"
            width="half"
            loading={sending}
            disabled={sending || overview.offline}
            onPress={() => void handleRequestPickup()}
          />
        </View>
        {overview.offline && (
          <AppText variant="caption" style={styles.muted}>Requesting collection needs a connection.</AppText>
        )}
        {!!submitError && (
          <AppText accessibilityRole="alert" variant="bodySmall" style={styles.error}>{submitError}</AppText>
        )}
      </View>

      <CollectionRequestFormModal
        visible={isAddRecordVisible}
        editingRecordId={editingRecordId}
        pluckerName={pluckerName}
        weight={weight}
        formError={formError}
        onClose={closeAddRecord}
        onChangePluckerName={setPluckerName}
        onChangeWeight={setWeight}
        onSubmit={editingRecordId ? handleSaveRecord : handleAddRecord}
        onDelete={handleDeleteRecord}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    flex: 1,
  },
  title: {
    marginBottom: 20,
  },
  requestFactoryAndDate: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 16,
    marginBottom: 20,
  },
  factory: {
    flex: 1,
    gap: 8,
  },
  date: {
    gap: 8,
    paddingBottom: 12,
  },

  stats: {
    flexDirection: "row",
    gap: 50,
    marginBottom: 20,
  },
  empty: { gap: spacing.md, paddingVertical: spacing.lg },
  muted: { color: colors.text.secondary },
  error: { color: colors.error },
  actions: {
    flexDirection: "row",
    gap: spacing.md,
    marginTop: "auto",
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
  },
});
