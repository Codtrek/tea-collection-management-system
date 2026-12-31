import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Animated, Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { AppButton, AppInput, AppText, Dropdown, GeneralHeader, PasswordInput, Screen } from "@/components/ui";
import { addEstateWorker, useSavedEstateWorkers, workerFormErrors } from "@/data/estateWorkers";
import { useLoadEstateWorkers, workerErrorMessage } from "@/hooks/useLoadEstateWorkers";
import { colors } from "@/theme";
import { changeManagerAssignment, getOwnedEstates, getOwnerEmployees, registerEstateManager, type EmployeeDirectory, type OwnerEmployee, type OwnedEstate } from "../services/api/estate-owner.api";
import { getErrorMessages } from "../services/api/client";

const emptyForm = { name: "", phone: "", nic: "", dateOfBirth: "", password: "", confirmPassword: "" };
type Tab = "Managers" | "Workers";

export default function Employees() {
  const router = useRouter();
  const { estateId: requestedEstate } = useLocalSearchParams<{ estateId?: string }>();
  const [directory, setDirectory] = useState<EmployeeDirectory>({ employees: [], availableEstates: [] });
  const [ownedEstates, setOwnedEstates] = useState<OwnedEstate[]>([]);
  const [estateId, setEstateId] = useState("");
  const [tab, setTab] = useState<Tab>("Managers");
  const [registering, setRegistering] = useState(Boolean(requestedEstate));
  const [selectedEmployee, setSelectedEmployee] = useState<number | null>(null);
  const [destination, setDestination] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [formErrors, setFormErrors] = useState<Partial<Record<keyof typeof emptyForm, string>>>({});
  const [estateError, setEstateError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [addingWorker, setAddingWorker] = useState(false);
  const [workerName, setWorkerName] = useState("");
  const [workerContact, setWorkerContact] = useState("");
  const [workerErrors, setWorkerErrors] = useState<{ name?: string; contact?: string; save?: string }>({});
  const [savingWorker, setSavingWorker] = useState(false);
  const submittingWorker = useRef(false);
  const estates = directory.availableEstates;
  const estateOptions = ownedEstates.map(({ id, name }) => ({ id, name }));
  const activeEstate = estateOptions.find(estate => String(estate.id) === estateId);
  const workers = useSavedEstateWorkers(estateId);
  const workersLoad = useLoadEstateWorkers(estateId);

  useFocusEffect(useCallback(() => {
    let active = true;
    setLoading(true);
    setLoadError("");
    Promise.all([getOwnerEmployees(), getOwnedEstates()]).then(([result, ownerEstates]) => {
      if (!active) return;
      setDirectory(result);
      setOwnedEstates(ownerEstates);
      const items = ownerEstates;
      setEstateId(current => requestedEstate && items.some(item => String(item.id) === requestedEstate)
        ? requestedEstate
        : items.some(item => String(item.id) === current) ? current : items.length ? String(items[0].id) : "");
    }).catch(cause => {
      if (active) setLoadError(getErrorMessages(cause, "Could not load employees.").join("\n"));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [attempt, requestedEstate]));

  async function updateAssignment(employee: OwnerEmployee) {
    const assign = employee.estateId === null;
    const target = employee.estateId ?? Number(destination);
    if (!target || saving) return;
    setSaving(true); setError(""); setSuccess("");
    try {
      await changeManagerAssignment(employee.id, target, assign);
      setSuccess(assign ? `Assigned ${employee.name} to ${estates.find(item => item.id === target)?.name}.` : `Ended ${employee.name}'s assignment to ${employee.estateName}.`);
      setSelectedEmployee(null);
    } catch (cause) { setError(getErrorMessages(cause, "Could not change this assignment.").join("\n")); }
    finally { setSaving(false); setAttempt(value => value + 1); }
  }

  function field(key: keyof typeof form) {
    return { value: form[key], editable: !saving, onChangeText: (value: string) => {
      setSuccess(""); setError(""); setFormErrors(previous => ({ ...previous, [key]: undefined })); setForm(previous => ({ ...previous, [key]: value }));
    } };
  }

  async function submit() {
    if (saving) return;
    setSuccess(""); setError(""); setFormErrors({}); setEstateError("");
    const requiredErrors: Partial<Record<keyof typeof emptyForm, string>> = {};
    (Object.keys(form) as (keyof typeof emptyForm)[]).forEach(key => { if (!form[key].trim()) requiredErrors[key] = "This field is required."; });
    if (Object.keys(requiredErrors).length || !estateId) {
      setFormErrors(requiredErrors);
      if (!estateId) setEstateError("Select an estate.");
      return;
    }
    if (form.password !== form.confirmPassword) { setFormErrors({ confirmPassword: "Passwords do not match." }); return; }
    setSaving(true);
    try {
      const manager = await registerEstateManager({ ...form, estateId: Number(estateId), name: form.name.trim(), phone: form.phone.trim(), nic: form.nic.trim().toUpperCase(), dateOfBirth: form.dateOfBirth.trim() });
      setForm(emptyForm); setFormErrors({}); setRegistering(false); setAttempt(value => value + 1); setSuccess(`${manager.name} is now registered as manager of ${manager.estateName}.`);
    } catch (cause) {
      const messages = getErrorMessages(cause, "Could not register the manager.");
      const mapped = mapManagerFieldErrors(messages);
      setFormErrors(mapped.fields);
      setEstateError(mapped.estate);
      if (mapped.unmapped.length) setError(mapped.unmapped.join("\n"));
    }
    finally { setSaving(false); }
  }

  function closeAddWorker() {
    if (!submittingWorker.current) setAddingWorker(false);
  }

  async function saveWorker() {
    if (submittingWorker.current) return;
    const nextErrors = workerFormErrors(workerName, workerContact);
    setWorkerErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    submittingWorker.current = true;
    setSavingWorker(true);
    try {
      await addEstateWorker(estateId, workerName.trim(), workerContact.trim());
      setWorkerName(""); setWorkerContact(""); setAddingWorker(false);
    } catch (cause) {
      setWorkerErrors({ save: workerErrorMessage(cause, "Could not add the worker.") });
    } finally {
      submittingWorker.current = false;
      setSavingWorker(false);
    }
  }

  const estateManagers = useMemo(() => directory.employees.filter(employee => employee.estateId === Number(estateId)), [directory.employees, estateId]);
  const visibleWorkers = workers ?? [];

  return (
    <Screen
      scroll
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      style={styles.screen}
      header={
        <GeneralHeader
          title="Employee Management"
          description="Manage the managers and workers across your estates."
          height={180}
        >
          <View style={styles.headerTabs}>
            {(["Managers", "Workers"] as const).map(value => <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: tab === value }} onPress={() => { setTab(value); setSelectedEmployee(null); setRegistering(false); }} style={[styles.tab, tab === value && styles.activeTab]}>
              <AppText style={[styles.tabText, tab === value && styles.activeTabText]}>{value}</AppText>
            </Pressable>)}
          </View>
        </GeneralHeader>
      }
    >

      {activeEstate ? <EstatePicker name={activeEstate.name} estateId={estateId} estates={estateOptions} onChange={value => { setEstateId(value); setSelectedEmployee(null); setRegistering(false); }} /> : !loading && !loadError ? <AppText style={styles.noEstates}>No estates have been registered.</AppText> : null}

      
      {loading ? <ActivityIndicator color={colors.brandDark} style={styles.loader} /> : loadError ? <View style={styles.errorBlock}><AppText style={styles.error}>{loadError}</AppText><AppButton title="Retry" onPress={() => setAttempt(value => value + 1)} /></View> : tab === "Managers" ? <>
        <View style={styles.sectionHeading}><View><AppText style={styles.sectionTitle}>Estate Managers</AppText><AppText style={styles.count}>{estateManagers.length} {estateManagers.length === 1 ? "manager" : "managers"}</AppText></View>
          {estates.length > 0 && <Pressable style={styles.addButton} onPress={() => { setRegistering(value => !value); setSelectedEmployee(null); setError(""); }}><Ionicons name={registering ? "close" : "add"} size={20} color={colors.white} /><AppText style={styles.addText}>{registering ? "Close" : "Add Manager"}</AppText></Pressable>}
        </View>
        {estateManagers.length === 0 && <EmployeeEmptyState message="No estate managers registered for this estate yet." />}
        {estateManagers.map(employee => <ManagerCard key={employee.id} employee={employee} selected={selectedEmployee === employee.id} destination={destination} estates={estates} saving={saving} onMenu={() => { setSelectedEmployee(selectedEmployee === employee.id ? null : employee.id); setDestination(estates.length === 1 ? String(estates[0].id) : ""); setError(""); setRegistering(false); }} onDestination={setDestination} onUpdate={() => updateAssignment(employee)} />)}
        {registering && estates.length > 0 && <View style={styles.formCard}><AppText style={styles.formTitle}>Add Estate Manager</AppText>
          <Dropdown accessibilityLabel="Estate" value={estateId} onChange={value => { setEstateId(value); setEstateError(""); }} placeholder="Select an estate" options={estates.map(estate => ({ value: String(estate.id), label: estate.name }))} />
          {estateError ? <AppText style={styles.fieldError}>{estateError}</AppText> : null}
          <AppInput label="Manager name" maxLength={32} containerStyle={styles.fieldSpace} error={formErrors.name} {...field("name")} />
          <AppInput label="Phone number" keyboardType="phone-pad" error={formErrors.phone} {...field("phone")} />
          <AppInput label="NIC" autoCapitalize="characters" maxLength={12} error={formErrors.nic} {...field("nic")} />
          <AppInput label="Date of birth" placeholder="YYYY-MM-DD" maxLength={10} error={formErrors.dateOfBirth} {...field("dateOfBirth")} />
          <PasswordInput label="Password" helperText="Use at least 8 characters." error={formErrors.password} {...field("password")} />
          <PasswordInput label="Confirm password" error={formErrors.confirmPassword} {...field("confirmPassword")} />
          <AppButton title="Add Manager" loading={saving} onPress={submit} />
        </View>}
      </> : <>
        <View style={styles.sectionHeading}><View><AppText style={styles.sectionTitle}>Estate Workers</AppText>{workers && <AppText style={styles.count}>{workers.length} {workers.length === 1 ? "worker" : "workers"}</AppText>}</View>
          {activeEstate && <Pressable style={styles.addButton} onPress={() => { setWorkerName(""); setWorkerContact(""); setWorkerErrors({}); setAddingWorker(true); }}><Ionicons name="add" size={20} color={colors.white} /><AppText style={styles.addText}>Add Worker</AppText></Pressable>}
        </View>
        {!!workersLoad.error && <View style={styles.errorBlock}><AppText accessibilityRole="alert" style={styles.error}>{workersLoad.error}</AppText><AppButton title="Retry" onPress={workersLoad.retry} /></View>}
        {!workers && workersLoad.loading ? <ActivityIndicator color={colors.brandDark} style={styles.loader} /> : !workers && workersLoad.error ? null : !visibleWorkers.length ? <EmployeeEmptyState message="No workers have been added for this estate yet." /> : visibleWorkers.map(worker => <View key={worker.id} style={styles.workerCard}><View style={[styles.avatar, styles.workerAvatar]}><AppText style={[styles.initials, { color: colors.brandDark }]}>{initials(worker.name)}</AppText></View><View style={styles.personCopy}><AppText style={styles.personName}>{worker.name}</AppText>{!!worker.contactNumber && <AppText style={styles.phoneLine}><Ionicons name="call-outline" size={14} color={colors.text.secondary} />  {worker.contactNumber}</AppText>}</View></View>)}
        <Modal visible={addingWorker} transparent animationType="fade" onRequestClose={closeAddWorker}>
          <View style={styles.workerModalBackdrop}><View style={styles.workerForm}>
            <AppText style={styles.formTitle}>Add Worker</AppText>
            <AppInput label="Name" accessibilityLabel="Worker name" value={workerName} editable={!savingWorker} error={workerErrors.name} onChangeText={value => { setWorkerName(value); setWorkerErrors(previous => ({ ...previous, name: undefined })); }} autoCapitalize="words" />
            <AppInput label="Contact number" accessibilityLabel="Contact number" value={workerContact} editable={!savingWorker} error={workerErrors.contact} onChangeText={value => { setWorkerContact(value); setWorkerErrors(previous => ({ ...previous, contact: undefined })); }} keyboardType="phone-pad" />
            {!!workerErrors.save && <AppText accessibilityRole="alert" style={styles.error}>{workerErrors.save}</AppText>}
            <View style={styles.workerFormActions}><AppButton title="Cancel" variant="secondary" width="half" disabled={savingWorker} onPress={closeAddWorker} /><AppButton title="Add Worker" width="half" loading={savingWorker} onPress={saveWorker} /></View>
          </View></View>
        </Modal>
      </>}
      <View style={{ height: 30 }} />
    </Screen>
  );
}

function ManagerCard({ employee, selected, destination, estates, saving, onMenu, onDestination, onUpdate }: {
  employee: OwnerEmployee; selected: boolean; destination: string; estates: EmployeeDirectory["availableEstates"]; saving: boolean;
  onMenu: () => void; onDestination: (value: string) => void; onUpdate: () => void;
}) {
  return <View style={styles.managerWrap}><View style={styles.managerCard}>
    <View style={[styles.avatar, styles.managerAvatar]}><AppText style={styles.initials}>{initials(employee.name)}</AppText></View>
    <View style={styles.personCopy}><AppText style={styles.personName}>{employee.name}</AppText>
      {employee.phone ? <AppText style={styles.phoneLine}><Ionicons name="call-outline" size={14} color={colors.text.secondary} />  {employee.phone}</AppText> : null}
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel={`Options for ${employee.name}`} onPress={onMenu} hitSlop={10} style={styles.menuButton}><Ionicons name="ellipsis-vertical" size={20} color="#52635A" /></Pressable>
  </View>{selected && <View style={styles.managerActions}>{employee.estateId === null ? <>
      <AppText style={styles.actionHint}>Assign this manager to an estate</AppText><Dropdown accessibilityLabel="Assign to estate" value={destination} onChange={onDestination} placeholder="Select estate" options={estates.map(estate => ({ value: String(estate.id), label: estate.name }))} />
      <AppButton title="Assign Manager" loading={saving} disabled={!destination} onPress={onUpdate} />
    </> : <><AppText style={styles.actionHint}>End {employee.name}’s assignment to {employee.estateName}?</AppText><AppButton title="End Assignment" loading={saving} onPress={onUpdate} /></>}</View>}</View>;
}

function EstatePicker({ name, estateId, estates, onChange }: { name: string; estateId: string; estates: EmployeeDirectory["availableEstates"]; onChange: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  const [menuHeight] = useState(() => new Animated.Value(0));
  const options = estates.filter(estate => String(estate.id) !== estateId);
  const targetHeight = Math.min(options.length * 50, 260);
  useEffect(() => {
    Animated.timing(menuHeight, { toValue: open ? targetHeight : 0, duration: 200, useNativeDriver: false }).start();
  }, [menuHeight, open, targetHeight]);
  return <View style={styles.estatePickerWrap}>
    <Pressable accessibilityRole="button" accessibilityLabel="Select estate" accessibilityState={{ expanded: open }} disabled={!options.length} onPress={() => setOpen(value => !value)} style={[styles.estatePicker, open && styles.estatePickerOpen]}>
      <View style={styles.pinBox}><Ionicons name="location-outline" size={22} color={colors.brandDark} /></View>
      <View style={styles.estateCopy}><AppText style={styles.eyebrow}>ESTATE</AppText><AppText style={styles.estateName} numberOfLines={1}>{name}</AppText></View>
      {options.length > 0 && <Ionicons name={open ? "chevron-up" : "chevron-down"} size={20} color={colors.text.tertiary} />}
    </Pressable>
    <Animated.View pointerEvents={open ? "auto" : "none"} style={[styles.estateOptions, { height: menuHeight, opacity: menuHeight.interpolate({ inputRange: [0, Math.max(targetHeight, 1)], outputRange: [0, 1] }) }]}>
      <ScrollView contentContainerStyle={styles.estateOptionsContent} nestedScrollEnabled showsVerticalScrollIndicator={options.length > 5}>
        {options.map(estate => <Pressable key={estate.id} accessibilityRole="button" onPress={() => { onChange(String(estate.id)); setOpen(false); }} style={styles.estateOption}>
          <AppText style={styles.estateOptionText}>{estate.name}</AppText>
        </Pressable>)}
      </ScrollView>
    </Animated.View>
  </View>;
}

function initials(name: string) { return name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase(); }

function mapManagerFieldErrors(messages: string[]) {
  const fields: Partial<Record<keyof typeof emptyForm, string>> = {};
  let estate = "";
  const unmapped: string[] = [];
  for (const message of messages) {
    const text = message.toLowerCase();
    if (/confirm.?password|password.*match|match.*password/.test(text)) fields.confirmPassword = message;
    else if (/password/.test(text)) fields.password = message;
    else if (/phone|contact number/.test(text)) fields.phone = message;
    else if (/\bnic\b|identity card/.test(text)) fields.nic = message;
    else if (/date of birth|\bdob\b|birth date/.test(text)) fields.dateOfBirth = message;
    else if (/\bname\b/.test(text)) fields.name = message;
    else if (/estate/.test(text)) estate = message;
    else unmapped.push(message);
  }
  return { fields, estate, unmapped };
}

function EmployeeEmptyState({ message }: { message: string }) {
  return <View style={styles.emptyState}>
    <Svg width={112} height={88} viewBox="0 0 112 88" accessibilityLabel="No employees illustration">
      <Rect x="15" y="10" width="82" height="66" rx="16" fill="#F2F7F3" />
      <Circle cx="47" cy="36" r="10" fill="#CDE5D4" />
      <Path d="M30 62c1.5-10 7.7-15 17-15s15.5 5 17 15" fill="#8DBB9A" />
      <Circle cx="73" cy="38" r="8" fill="#E4EFE7" />
      <Path d="M64 59c1-7 4.2-11 9-11s8 4 9 11" fill="#B5D4BE" />
      <Circle cx="89" cy="19" r="9" fill={colors.brandDark} />
      <Path d="M89 15v8m-4-4h8" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
    </Svg>
    <AppText style={styles.emptyStateText}>{message}</AppText>
  </View>;
}

const styles = StyleSheet.create({
  screen: { paddingTop: 16, paddingBottom: 10 },
  noEstates: { color: colors.text.secondary, fontSize: 14, lineHeight: 20, marginBottom: 16 },
  headerTabs: { flexDirection: "row", alignItems: "center", minHeight: 45},
  headerBackButton: { width: 34, height: 44, alignItems: "flex-start", justifyContent: "center" },
  estatePickerWrap: { position: "relative", zIndex: 10, marginBottom: 16, borderWidth: 1, borderColor: "#E1EAE4", borderRadius: 16, backgroundColor: colors.white, shadowColor: "#173B26", shadowOpacity: 0.04, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 10 },
  estatePicker: { minHeight: 72, paddingHorizontal: 13, flexDirection: "row", alignItems: "center", gap: 11, borderRadius: 16 },
  estatePickerOpen: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  pinBox: { width: 42, height: 42, borderRadius: 12, backgroundColor: "#E4F2E9", alignItems: "center", justifyContent: "center" },
  estateCopy: { flex: 1 }, eyebrow: { color: colors.text.tertiary, fontSize: 10, lineHeight: 13, fontWeight: "700", letterSpacing: 0.6 },
  estateName: { color: colors.text.primary, fontSize: 15, lineHeight: 19, fontWeight: "700" },
  estateOptions: { position: "absolute", top: 71, left: -1, right: -1, overflow: "hidden", borderWidth: 1, borderTopWidth: 0, borderColor: "#E1EAE4", borderBottomLeftRadius: 16, borderBottomRightRadius: 16, backgroundColor: colors.white, elevation: 12, zIndex: 11 },
  estateOptionsContent: { paddingBottom: 2 },
  estateOption: { minHeight: 50, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border.light },
  estateOptionText: { color: colors.text.primary, fontSize: 14 }, estateOptionSelected: { color: colors.brandDark, fontWeight: "700" },
  tab: { flex: 1, alignItems: "center", justifyContent: "center", height: 45, borderBottomWidth: 2, borderBottomColor: "transparent" }, activeTab: { borderBottomColor: colors.brandSurface },
  tabText: { color: colors.brandDark, fontSize: 14, fontWeight: "600" }, activeTabText: { color: colors.black },
  sectionHeading: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  sectionTitle: { color: colors.text.primary, fontSize: 16, lineHeight: 21, fontWeight: "700" }, count: { color: colors.text.secondary, fontSize: 12, lineHeight: 16, marginTop: 1 },
  addButton: { height: 42, borderRadius: 13, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: colors.brandDark },
  addText: { color: colors.white, fontSize: 13, fontWeight: "700" },
  managerWrap: { marginBottom: 10, borderRadius: 17, backgroundColor: colors.white, borderWidth: 1, borderColor: "#E1EAE4", overflow: "hidden", shadowColor: "#173B26", shadowOpacity: 0.04, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  managerCard: { minHeight: 72, paddingHorizontal: 13, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 12 },
  avatar: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  managerAvatar: { backgroundColor: "#DDEFE3" }, workerAvatar: { backgroundColor: "#E2EAF9" },
  initials: { color: colors.brandDark, fontSize: 15, fontWeight: "700" }, personCopy: { flex: 1, gap: 2 }, personName: { color: colors.text.primary, fontSize: 14, lineHeight: 19, fontWeight: "700" },
  phoneLine: { color: colors.text.secondary, fontSize: 12, lineHeight: 16 },
  menuButton: { width: 24, height: 36, alignItems: "center", justifyContent: "center" },
  managerActions: { paddingHorizontal: 14, paddingTop: 4, paddingBottom: 14, gap: 10 }, actionHint: { color: colors.text.secondary, fontSize: 13 },
  emptyState: { minHeight: 160, alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 16, backgroundColor: "#F8FAF8" },
  emptyStateText: { color: colors.text.secondary, fontSize: 14, lineHeight: 20, textAlign: "center" },
  formCard: { marginTop: 4, padding: 14, gap: 10, borderWidth: 1, borderColor: colors.brandBorder, borderRadius: 16 },
  fieldError: { marginTop: -8, marginBottom: 2, color: colors.error, fontSize: 12, lineHeight: 16 },
  workerModalBackdrop: { flex: 1, justifyContent: "center", padding: 20, backgroundColor: "rgba(0,0,0,0.35)" },
  workerForm: { width: "100%", maxWidth: 420, alignSelf: "center", padding: 18, gap: 12, borderRadius: 16, backgroundColor: colors.white },
  workerFormActions: { flexDirection: "row", gap: 10 },
  formTitle: { color: colors.text.primary, fontSize: 16, fontWeight: "700" }, fieldSpace: { marginTop: 4 },
  workerCard: { minHeight: 72, marginBottom: 10, paddingHorizontal: 13, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 17, backgroundColor: colors.white, borderWidth: 1, borderColor: "#E1EAE4" },
  error: { color: colors.error, marginBottom: 8 }, success: { color: colors.brandDark, marginBottom: 8 }, loader: { marginVertical: 24 }, errorBlock: { gap: 8 },
});
