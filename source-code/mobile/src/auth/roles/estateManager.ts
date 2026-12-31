import { createEstateRole } from "./estateRole";

export const estateManager = createEstateRole({
  role: "Estate Manager",
  area: "estate-manager",
  home: "/estate-manager",
});
