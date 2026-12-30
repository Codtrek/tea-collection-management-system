import { createEstateRole } from "./estateRole";

export const estateOwner = createEstateRole({
  role: "Estate Owner",
  area: "(estate-owner)",
  home: "/(estate-owner)/home",
});
