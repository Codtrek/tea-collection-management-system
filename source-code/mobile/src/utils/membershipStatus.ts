import type { PillTone } from "@/components/estate-owner/StatusPill";
import type {
  MembershipStatus,
  OwnerMembership,
} from "@/app/services/api/memberships.api";

/** "24 Dec 2026" */
export function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export const MEMBERSHIP_PILLS: Record<
  MembershipStatus,
  { label: string; tone: PillTone }
> = {
  pending: { label: "Pending", tone: "warning" },
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Rejected", tone: "error" },
  left: { label: "Left", tone: "neutral" },
  suspended: { label: "Suspended", tone: "error" },
};

/** The lines under a factory's name on an estate: what the status means for the owner. */
export function membershipLines(link: OwnerMembership): string[] {
  switch (link.status) {
    case "pending":
      return [`Waiting for ${link.factoryName} to decide.`];
    case "approved":
      return [
        [
          link.supplierNo && `Supplier no. ${link.supplierNo}`,
          link.routeName && `route ${link.routeName}`,
        ]
          .filter(Boolean)
          .join(" · ") || "Approved supplier.",
      ];
    case "rejected":
      return [
        ...(link.reason ? [`Reason: ${link.reason}`] : []),
        link.reapplyAfter
          ? `You can ask again on ${formatDay(link.reapplyAfter)}.`
          : "You can ask again now.",
      ];
    case "left":
      return ["This estate no longer supplies this factory."];
    case "suspended":
      return ["Paused by the factory. Contact them."];
  }
}

/** Each factory's latest link with an estate (memberships come newest first). */
export function latestLinks(
  memberships: OwnerMembership[],
  estateId: number,
): OwnerMembership[] {
  const seen = new Set<number>();
  return memberships.filter((link) => {
    if (link.estateId !== estateId || seen.has(link.factoryId)) return false;
    seen.add(link.factoryId);
    return true;
  });
}

/** The factories an estate can request collection from. */
export function approvedFactories(
  memberships: OwnerMembership[],
  estateId: number,
): { id: number; name: string }[] {
  return latestLinks(memberships, estateId)
    .filter((link) => link.status === "approved")
    .map((link) => ({ id: link.factoryId, name: link.factoryName }));
}

/** One line for an estate card: "Supplies X" / "Waiting for 2 factories" / "Not linked yet". */
export function estateLinkSummary(
  memberships: OwnerMembership[],
  estateId: number,
): { label: string; tone: PillTone } {
  const links = latestLinks(memberships, estateId);
  const approved = links.filter((link) => link.status === "approved");
  if (approved.length > 0) {
    return {
      label: `Supplies ${approved.map((link) => link.factoryName).join(", ")}`,
      tone: "success",
    };
  }
  const pending = links.filter((link) => link.status === "pending").length;
  if (pending > 0) {
    return {
      label: `Waiting for ${pending} ${pending === 1 ? "factory" : "factories"}`,
      tone: "warning",
    };
  }
  if (links.some((link) => link.status === "suspended")) {
    return { label: "Paused by the factory", tone: "error" };
  }
  return { label: "Not linked yet", tone: "neutral" };
}

/** Whether an estate can ask this factory now, and if not, why (shown in the estate picker). */
export function joinState(
  memberships: OwnerMembership[],
  estateId: number,
  factoryId: number,
  now = Date.now(),
): { canAsk: boolean; note: string } {
  const link = latestLinks(memberships, estateId).find(
    (item) => item.factoryId === factoryId,
  );
  if (!link || link.status === "left") return { canAsk: true, note: "" };
  switch (link.status) {
    case "pending":
      return { canAsk: false, note: "Pending" };
    case "approved":
      return { canAsk: false, note: "Supplies this factory" };
    case "suspended":
      return { canAsk: false, note: "Paused by the factory" };
    case "rejected":
      return link.reapplyAfter && new Date(link.reapplyAfter).getTime() > now
        ? { canAsk: false, note: `Ask again on ${formatDay(link.reapplyAfter)}` }
        : { canAsk: true, note: "Turned down before" };
  }
}
