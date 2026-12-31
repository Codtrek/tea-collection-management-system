import type { EstateDocumentEntity } from './estate-document.entity';

/**
 * An estate's documents a factory may see: the ones kept for that factory, and the owner's own
 * papers that belong to no factory (the caller already works with the estate). Another
 * factory's documents are never shown.
 */
export function visibleDocuments(
  documents: EstateDocumentEntity[],
  factoryId: number,
): EstateDocumentEntity[] {
  return documents.filter(
    (d) =>
      d.factoryId === factoryId ||
      d.factoryId === null ||
      d.factoryId === undefined,
  );
}
