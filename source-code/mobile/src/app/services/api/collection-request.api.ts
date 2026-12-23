import { apiRequest } from "./client";
import { readSessionValue } from "./estate-owner.api";

export interface CollectionRequest {
  id: number;
  estateId: number;
  /** The factory that collects (one of the estate's approved factories). */
  factoryId: number | null;
  requestedByUserId: number;
  teaWeightKg: string | null;
  notes: string | null;
  status: "open" | "accepted" | "collected" | "delivered" | "cancelled";
  createdAt: string;
  updatedAt: string;
  cancelledAt: string | null;
  cancellationReason: string | null;
  cancelledByUserId: number | null;
}

export function getCollectionRequest(id: number, accessToken: string) {
  return apiRequest<CollectionRequest>(`/collection-request/${id}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}

export interface OwnerCollectionRequest extends CollectionRequest {
  estate: { id: number; name: string };
  factory: { id: number; name: string } | null;
  requestedBy: { name: string } | null;
}

interface CollectionRequestInput {
  estateId: number;
  notes?: string | null;
}

export interface NewCollectionRequest {
  estateId: number;
  /** Needed when the estate supplies more than one factory. */
  factoryId?: number;
  /** The owner's estimate of the leaf waiting, in kg. */
  teaWeightKg?: number;
  notes?: string | null;
}

export async function createCollectionRequest(fields: NewCollectionRequest) {
  const token = await readSessionValue("accessToken");
  if (!token) throw new Error("Sign in to request collection.");
  return apiRequest<CollectionRequest>("/collection-request/create", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(fields),
  });
}

type CollectionRequestPatch =
  | CollectionRequestInput
  | { notes: string | null; teaWeightKg: number }
  | { notes: string | null }
  | { teaWeightKg: number };

async function sendRequestUpdate(id: number, method: "PUT" | "PATCH", fields: CollectionRequestPatch) {
  const token = await readSessionValue("accessToken");
  if (!token) throw new Error("Sign in to edit your collection request.");
  return apiRequest<{ id: number }>(`/collection-request/${id}`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(fields),
  });
}

export function replaceCollectionRequest(id: number, fields: CollectionRequestInput) {
  return sendRequestUpdate(id, "PUT", fields);
}

export function patchCollectionRequest(id: number, fields: CollectionRequestPatch) {
  return sendRequestUpdate(id, "PATCH", fields);
}

export async function cancelCollectionRequest(id: number, reason: string) {
  const token = await readSessionValue("accessToken");
  if (!token) throw new Error("Sign in to cancel your collection request.");
  return apiRequest<Pick<CollectionRequest, "id" | "status" | "cancelledAt" | "cancellationReason" | "cancelledByUserId">>(`/collection-request/${id}/cancel`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ reason }),
  });
}

export async function getOwnerCollectionRequests() {
  const token = await readSessionValue("accessToken");
  if (!token) throw new Error("Sign in to view your collection requests.");

  return apiRequest<OwnerCollectionRequest[]>("/collection-request", {
    headers: { Authorization: `Bearer ${token}` },
  });
}
