import { agentApiRequest } from "./client";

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
  status: "pending";
}

export interface AgentCollectionRequestDecision {
  requestId: number;
  assignmentId: number;
  requestStatus: "open" | "accepted";
  assignmentStatus: "accepted" | "rejected";
  acceptedAt?: string;
  rejectedAt?: string;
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
): Promise<AgentCollectionRequestDecision> {
  return agentApiRequest<AgentCollectionRequestDecision>(
    `${COLLECTION_REQUESTS_ENDPOINT}/${requestId}/reject`,
    { method: "POST" },
  );
}
