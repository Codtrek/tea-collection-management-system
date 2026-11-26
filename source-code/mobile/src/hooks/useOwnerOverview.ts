import { getOwnedEstates, type OwnedEstate } from "@/app/services/api/estate-owner.api";
import {
  getOwnerCollectionRequests,
  type OwnerCollectionRequest,
} from "@/app/services/api/collection-request.api";
import { getMemberships, type OwnerMembership } from "@/app/services/api/memberships.api";
import { useOwnerData } from "./useOwnerData";

/** What the owner's estate screens show: their estates, each estate's factory links and requests. */
export interface OwnerOverview {
  estates: OwnedEstate[];
  memberships: OwnerMembership[];
  requests: OwnerCollectionRequest[];
}

export async function loadOwnerOverview(): Promise<OwnerOverview> {
  const [estates, memberships, requests] = await Promise.all([
    getOwnedEstates(),
    getMemberships(),
    getOwnerCollectionRequests(),
  ]);
  return { estates, memberships, requests };
}

/** One cached copy shared by Home, Estates, the estate page and Request collection. */
export function useOwnerOverview() {
  return useOwnerData("overview", loadOwnerOverview);
}
