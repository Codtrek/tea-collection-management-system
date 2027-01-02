/*
  The portal path of one delivery. The id is encoded, so an old reference made before the
  letters-and-digits rule (e.g. "AE(-2026-12345", or one starting with "#" or "?") still opens.
  For today's ids ("AE-2026-04821", Sinhala or Tamil letters) the path is the same as before.
*/
export const collectionPath = (id: string, tail: '' | '/edit' = ''): string =>
  `/collections/${encodeURIComponent(id)}${tail}`
