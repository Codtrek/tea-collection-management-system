import { useCallback, useState } from "react";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { EstateCard } from "@/components/estate-owner";
import { teaGardenImage } from "@/data/estateOwnerEstates";
import { useEstateStore } from "@/store/estateStore";
import { AppText, GeneralHeader, Screen, SearchBar } from "@/components/ui";
import { getOwnedEstates, type OwnedEstate } from "../services/api/estate-owner.api";
import { colors, spacing } from "@/theme";

export default function Estates() {
  const localEstates = useEstateStore((state) => state.estates);
  const [estateProfiles, setEstates] = useState<OwnedEstate[] | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");

  useFocusEffect(useCallback(() => {
    let active = true;
    setEstates(null);
    setError("");
    void getOwnedEstates()
      .then((estates) => { if (active) setEstates(estates); })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load estates.");
      });
    return () => { active = false; };
  }, []));

  const query = search.trim().toLowerCase();
  const filteredEstates = query
    ? estateProfiles?.filter((estate) => [estate.name, estate.location].some((value) => value.toLowerCase().includes(query)))
    : estateProfiles;

  return (
    <Screen
      style={styles.container}
      header={
        <GeneralHeader title="Estates" description="Manage your estates and see insights!" height={180}>
          <View style={styles.headerActions}>
            <View style={styles.searchInput}>
              <SearchBar
                value={search}
                placeholder="Search by name or location"
                onChangeText={setSearch}
              />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add estate"
              onPress={() => router.push("/(estate-owner)/add-estate")}
              style={({ pressed }) => [styles.addEstateButton, pressed && styles.pressed]}
            >
              <Ionicons name="add" size={30} color={colors.brandDark} />
            </Pressable>
          </View>
        </GeneralHeader>
      }
    >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {error ? <AppText accessibilityRole="alert">{error}</AppText> : !filteredEstates ? (
          <AppText>Loading estates...</AppText>
        ) : filteredEstates.length > 0 ? (
          filteredEstates.map((estate) => (
            <EstateCard
              key={estate.id}
              imageSrc={localEstates.find((item) => item.id === String(estate.id))?.imageSrc ?? teaGardenImage}
              name={estate.name}
              location={estate.location}
              onPress={() => router.push({
                pathname: "./estate/[estateId]",
                params: { estateId: String(estate.id) },
              })}
            />
          ))
        ) : (
          <View style={styles.emptyState}>
            <View style={styles.emptyIcon}>
              <Ionicons name="search-outline" size={24} color={colors.brandDark} />
            </View>
            <AppText variant="subHeading" style={styles.emptyTitle}>No estates found</AppText>
            <AppText variant="bodySmall" style={styles.emptyCopy}>
              {query ? "Try another name or location." : "No estates are registered to your account."}
            </AppText>
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: "100%",
    paddingTop: spacing.lg,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  searchInput: { flex: 1, minWidth: 0 },
  addEstateButton: {
    width: 50,
    height: 50,
    borderRadius: 25,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.white,
  },
  pressed: { opacity: 0.82, transform: [{ scale: 0.96 }] },
  scroll: { flex: 1, width: "100%" },
  scrollContent: { paddingBottom: spacing.xl },
  emptyState: {
    alignItems: "center",
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xl * 1.5,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border.light,
    backgroundColor: colors.surface,
  },
  emptyIcon: {
    width: 52,
    height: 52,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 18,
    backgroundColor: colors.brandSurface,
    marginBottom: spacing.md,
  },
  emptyTitle: { color: colors.text.primary, marginBottom: spacing.xs },
  emptyCopy: { color: colors.text.secondary, textAlign: "center" },
});
