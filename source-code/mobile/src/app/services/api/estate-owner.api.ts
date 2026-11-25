import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { apiRequest } from "./client";

export interface OwnedEstate {
  id: number;
  name: string;
  location: string;
  /** As registered (numeric text), or null when not on file. */
  areaAcres: string | null;
  ytdDeliveriesKg: string;
  /** A factory has approved the estate, so it can request collection. */
  linked: boolean;
  managerName: string | null;
  managerPhone: string | null;
  managerNic: string | null;
}

export async function getOwnedEstates() {
  const token = await readSessionValue("accessToken");
  if (!token) throw new Error("Sign in to view your estates.");
  return apiRequest<OwnedEstate[]>("/collection-request/estates", {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export function readSessionValue(key: string) {
  return Platform.OS === "web"
    ? localStorage.getItem(key)
    : SecureStore.getItemAsync(key);
}

export interface CreateEstateInMobile {
  name: string;
  address: string;
  areaAcres: number;
}

export async function registerOwnedEstate(details: CreateEstateInMobile) {
  const token = await readSessionValue("accessToken");
  if (!token) throw new Error("Sign in to register an estate.");
  return apiRequest<Pick<OwnedEstate, "id" | "name" | "location">>("/mobile/estates", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(details),
  });
}

export interface ManagerRegistration {
  estateId: number;
  name: string;
  phone: string;
  nic: string;
  dateOfBirth: string;
  password: string;
  confirmPassword: string;
}

export interface OwnerEmployee {
  id: number;
  name: string;
  phone?: string;
  estateId: number | null;
  estateName: string | null;
}

export interface EmployeeDirectory {
  employees: OwnerEmployee[];
  availableEstates: Pick<OwnedEstate, "id" | "name">[];
}

async function ownerEmployeeRequest<T>(path: string, method = "GET", body?: unknown) {
  const token = await readSessionValue("accessToken");
  if (!token) throw new Error("Sign in to manage employees.");
  return apiRequest<T>(path, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

export function getOwnerEmployees() {
  return ownerEmployeeRequest<EmployeeDirectory>("/mobile/estates/employees");
}

export function changeManagerAssignment(employeeId: number, estateId: number, assign: boolean) {
  return ownerEmployeeRequest<{ ok: boolean }>(`/mobile/estates/${estateId}/managers/${employeeId}`, assign ? "PUT" : "DELETE");
}

export interface EstateWorkerRecord {
  id: number;
  name: string;
  contactNumber: string | null;
  isActive: boolean;
}

export function fetchEstateWorkers(estateId: string) {
  return ownerEmployeeRequest<EstateWorkerRecord[]>(`/mobile/estates/${estateId}/workers`);
}

export function createEstateWorker(estateId: string, details: { name: string; contactNumber: string }) {
  return ownerEmployeeRequest<EstateWorkerRecord>(`/mobile/estates/${estateId}/workers`, "POST", details);
}

export async function registerEstateManager(details: ManagerRegistration) {
  const token = await readSessionValue("accessToken");
  if (!token) throw new Error("Sign in to register a manager.");
  return apiRequest<{ id: number; name: string; estateName: string }>("/auth/mobile/estate-managers", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(details),
  });
}

/** Reads the owner profile returned by mobile sign-in or registration. */
export async function getSignedInOwnerName(): Promise<string> {
  const [token, storedUser] = await Promise.all([
    readSessionValue("accessToken"),
    readSessionValue("user"),
  ]);
  if (!token || !storedUser) return "";

  const user = JSON.parse(storedUser);
  return user?.role === "Estate Owner" && typeof user.name === "string"
    ? user.name.trim()
    : "";
}
