export function isBackendCollectionStop(
  stop: { source?: string } | null | undefined,
): boolean {
  return stop?.source === 'backend';
}
