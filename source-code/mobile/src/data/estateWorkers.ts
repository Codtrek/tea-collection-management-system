import { useSyncExternalStore } from "react";

import { createEstateWorker, fetchEstateWorkers, type EstateWorkerRecord } from "@/app/services/api/estate-owner.api";

export interface EstateWorker {
  id: string;
  name: string;
  role: string;
  contactNumber: string;
  present: boolean;
}

// Workers are stored in the backend; this is the shared copy the screens read.
// Attendance (`present` and its time) is still kept in memory only.
const savedWorkersByEstate = new Map<string, EstateWorker[]>();
const attendanceSavedAt = new Map<string, number>();
const listeners = new Set<() => void>();
/** Workers added per estate, so a list requested before an add can't remove the new worker. */
const addCounts = new Map<string, number>();

function toEstateWorker(worker: EstateWorkerRecord, present = false): EstateWorker {
  return { id: String(worker.id), name: worker.name, contactNumber: worker.contactNumber ?? "", role: "Tea plucker", present };
}

/** The built-in sample estates have text ids and don't exist in the backend. */
export function isBackendEstate(estateId: string | undefined): estateId is string {
  return estateId !== undefined && /^\d+$/.test(estateId);
}

/** The first thing wrong with a new worker's details, by field (same rules as the backend). */
export function workerFormErrors(name: string, contactNumber: string): { name?: string; contact?: string } {
  const errors: { name?: string; contact?: string } = {};
  const trimmedName = name.trim();
  const trimmedContact = contactNumber.trim();
  if (!trimmedName) errors.name = "Enter the worker's name.";
  else if (trimmedName.length < 2 || trimmedName.length > 100) errors.name = "The name must be 2 to 100 characters.";
  if (!trimmedContact) errors.contact = "Enter a contact number.";
  else if (!/^\+?[0-9 ]{7,20}$/.test(trimmedContact)) errors.contact = "Enter a valid contact number, using only digits and spaces.";
  return errors;
}

export function getEstateWorkers(
  estateId: string
): EstateWorker[] {
  return (savedWorkersByEstate.get(estateId) ?? []).map((worker) => ({
    ...worker,
  }));
}

export function getSavedEstateWorkers(
  estateId: string
): EstateWorker[] | undefined {
  return savedWorkersByEstate.get(estateId);
}

export function getAttendanceSavedAt(estateId: string): number | undefined {
  return attendanceSavedAt.get(estateId);
}

/** Loads the estate's active workers from the backend, keeping today's attendance marks. */
export async function loadEstateWorkers(estateId: string): Promise<void> {
  if (!isBackendEstate(estateId)) return;
  const addsBefore = addCounts.get(estateId);
  const records = await fetchEstateWorkers(estateId);
  if (addCounts.get(estateId) !== addsBefore) return loadEstateWorkers(estateId);
  const present = new Set(savedWorkersByEstate.get(estateId)?.filter((worker) => worker.present).map((worker) => worker.id));
  savedWorkersByEstate.set(
    estateId,
    records.filter((record) => record.isActive).sort((a, b) => a.id - b.id).map((record) => toEstateWorker(record, present.has(String(record.id))))
  );
  listeners.forEach((listener) => listener());
}

/** Saves the worker in the backend; it joins the list only once that has worked. */
export async function addEstateWorker(estateId: string, name: string, contactNumber: string): Promise<void> {
  if (!isBackendEstate(estateId)) throw new Error("This is a sample estate. Workers can only be added to a registered estate.");
  const worker = toEstateWorker(await createEstateWorker(estateId, { name, contactNumber }));
  addCounts.set(estateId, (addCounts.get(estateId) ?? 0) + 1);
  savedWorkersByEstate.set(estateId, [...(savedWorkersByEstate.get(estateId) ?? []), worker]);
  listeners.forEach((listener) => listener());
}

export function saveEstateWorkers(
  estateId: string,
  workers: EstateWorker[]
): void {
  savedWorkersByEstate.set(
    estateId,
    workers.map((worker) => ({ ...worker }))
  );
  attendanceSavedAt.set(estateId, Date.now());
  listeners.forEach((listener) => listener());
}

export function useSavedEstateWorkers(
  estateId: string | undefined
): EstateWorker[] | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => (estateId ? savedWorkersByEstate.get(estateId) : undefined),
    () => undefined
  );
}
