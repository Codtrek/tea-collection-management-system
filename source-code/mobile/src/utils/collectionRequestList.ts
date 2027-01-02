export function visibleCollectionRequests<T extends { createdAt: string }>(
  requests: readonly T[],
  expanded: boolean,
): T[] {
  const latestFirst = [...requests].sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );

  return expanded ? latestFirst : latestFirst.slice(0, 3);
}
