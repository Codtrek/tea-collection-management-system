import type { RoleAuth } from "@/auth/types";
import { collectionAgent } from "./collectionAgent";
import { estateManager } from "./estateManager";
import { estateOwner } from "./estateOwner";

/** Every role that can sign in to the mobile app. Add a new role here. */
export const mobileRoles: readonly RoleAuth[] = [collectionAgent, estateOwner, estateManager];
