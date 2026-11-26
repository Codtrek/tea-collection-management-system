import { apiRequest } from "./client";
import { readSessionValue } from "./estate-owner.api";

/** One active factory in the directory (`GET /mobile/factories`). */
export interface DirectoryFactory {
  id: number;
  name: string;
  /** The factory's area (its location). */
  area: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  acceptingNewSuppliers: boolean;
  /** Current grade rates (Rs/kg). Platform-wide today, so every factory shows the same. */
  rates: { super: number; normal: number; effectiveDate: string } | null;
}

export type MembershipStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "left"
  | "suspended";

/** One estate–factory link (`GET /mobile/memberships`), newest request first. */
export interface OwnerMembership {
  id: number;
  estateId: number;
  estateName: string;
  factoryId: number;
  factoryName: string;
  status: MembershipStatus;
  statusLabel: string;
  /** Why the factory said no (rejected only). */
  reason: string | null;
  /** While a rejection's waiting period runs: when the estate may ask again. */
  reapplyAfter: string | null;
  routeName: string | null;
  supplierNo: string | null;
  requestedAt: string;
  decidedAt: string | null;
}

/** One "Factory updates" item (`GET /mobile/notifications`). */
export interface OwnerNotification {
  id: number;
  type: string;
  title: string;
  body: string;
  read: boolean;
  estateId: number | null;
  createdAt: string;
}

async function ownerRequest<T>(path: string, init: RequestInit = {}) {
  const token = await readSessionValue("accessToken");
  if (!token) throw new Error("Sign in to see your factories.");
  return apiRequest<T>(path, {
    ...init,
    headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` },
  });
}

export function getFactories() {
  return ownerRequest<DirectoryFactory[]>("/mobile/factories");
}

export function getMemberships() {
  return ownerRequest<OwnerMembership[]>("/mobile/memberships");
}

export function requestToJoin(estateId: number, factoryId: number) {
  return ownerRequest<OwnerMembership>(`/mobile/estates/${estateId}/memberships`, {
    method: "POST",
    body: JSON.stringify({ factoryId }),
  });
}

export function getNotifications() {
  return ownerRequest<OwnerNotification[]>("/mobile/notifications");
}

export function markNotificationRead(id: number) {
  return ownerRequest<{ ok: boolean }>(`/mobile/notifications/${id}/read`, {
    method: "PATCH",
  });
}
