import { agentApiRequest } from "./client";

export interface AgentRouteAssignment {
  routeId: number;
  routeName: string;
  factoryId: number;
  factoryName: string | null;
  type: "PERMANENT" | "COVER";
  assignmentDate: string;
}

export interface AgentRouteAssignments {
  date: string;
  assignments: AgentRouteAssignment[];
}

export function getAgentRouteAssignments(): Promise<AgentRouteAssignments> {
  return agentApiRequest<AgentRouteAssignments>(
    "/dispatch/me/route-assignment",
  );
}

export interface AgentCollectionRequest {
  id: number;
  requestId: number;
  estateId: number;
  name: string;
  estateName: string;
  owner: string;
  phone: string | null;
  location: string;
  address: string | null;
  factoryId: number;
  factoryName: string | null;
  estimatedWeight: number;
  estimatedWeightKg: string | null;
  notes: string | null;
  requestDate: string;
  createdAt: string;
  status:
    | "pending"
    | "accepted"
    | "rejected"
    | "collected"
    | "delivered"
    | "cancelled";
  acceptedAt?: string;
  rejectedAt?: string;
  rejectionReason?: string | null;
  collectedAt?: string;
  collectedWeightKg?: string;
  deliveredAt?: string;
  receivedWeightKg?: string;
  cancelledAt?: string;
  cancellationReason?: string | null;
}

export interface AgentCollectionRequestDecision {
  requestId: number;
  assignmentId: number;
  requestStatus: "open" | "accepted" | "collected";
  assignmentStatus: "accepted" | "rejected" | "collected";
  acceptedAt?: string;
  rejectedAt?: string;
  rejectionReason?: string | null;
}

export interface AgentCollectionCapture {
  weightKg: number;
  ownerConfirmed: true;
  photoUri: string;
}

export interface AgentCollectionResult {
  requestId: number;
  assignmentId: number;
  requestStatus: "collected";
  assignmentStatus: "collected";
  collectedAt: string;
  collectedWeightKg: string;
}

export interface AgentCollectionCancellation {
  requestId: number;
  assignmentId: number;
  requestStatus: "cancelled";
  assignmentStatus: "cancelled";
  cancelledAt: string;
  cancellationReason: string | null;
}

const COLLECTION_REQUESTS_ENDPOINT = "/dispatch/me/collection-requests";

export function getAgentCollectionRequests(): Promise<AgentCollectionRequest[]> {
  return agentApiRequest<AgentCollectionRequest[]>(
    COLLECTION_REQUESTS_ENDPOINT,
  );
}

export function acceptAgentCollectionRequest(
  requestId: number,
): Promise<AgentCollectionRequestDecision> {
  return agentApiRequest<AgentCollectionRequestDecision>(
    `${COLLECTION_REQUESTS_ENDPOINT}/${requestId}/accept`,
    { method: "POST" },
  );
}

export function rejectAgentCollectionRequest(
  requestId: number,
  reason: string,
): Promise<AgentCollectionRequestDecision> {
  return agentApiRequest<AgentCollectionRequestDecision>(
    `${COLLECTION_REQUESTS_ENDPOINT}/${requestId}/reject`,
    {
      method: "POST",
      body: JSON.stringify({ reason }),
    },
  );
}

export function collectAgentCollectionRequest(
  requestId: number,
  capture: AgentCollectionCapture,
): Promise<AgentCollectionResult> {
  return agentApiRequest<AgentCollectionResult>(
    `${COLLECTION_REQUESTS_ENDPOINT}/${requestId}/collect`,
    {
      method: "POST",
      body: JSON.stringify(capture),
    },
  );
}

export function cancelAgentCollectionRequest(
  requestId: number,
  reason: string,
): Promise<AgentCollectionCancellation> {
  return agentApiRequest<AgentCollectionCancellation>(
    `${COLLECTION_REQUESTS_ENDPOINT}/${requestId}/cancel`,
    {
      method: "POST",
      body: JSON.stringify({ reason }),
    },
  );
}
