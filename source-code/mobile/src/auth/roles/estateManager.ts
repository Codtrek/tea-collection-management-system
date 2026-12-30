import type { RoleAuth } from "@/auth/types";
import { createEstateRole } from "./estateRole";

export const estateManager: RoleAuth = {
  ...createEstateRole({
    role: "Estate Manager",
    area: "estate-manager",
    home: "/estate-manager",
  }),
  // KNOWN BUG, kept as it was: a manager has to sign in again after every restart.
  // Deleting this line fixes it.
  restore: async () => undefined,
};
