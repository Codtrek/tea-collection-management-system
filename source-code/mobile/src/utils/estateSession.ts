import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

import type { LoginResult } from "@/app/services/api/auth.api";

/**
 * Saves an estate owner's or manager's session on this device, after signing in or registering.
 * Phones already hold sessions under these keys, so renaming one would sign people out.
 */
export async function saveEstateSession({ accessToken, user }: LoginResult): Promise<void> {
  const serializedUser = JSON.stringify(user);
  if (Platform.OS === "web") {
    localStorage.setItem("accessToken", accessToken);
    localStorage.setItem("user", serializedUser);
    return;
  }

  await SecureStore.setItemAsync("accessToken", accessToken);
  await SecureStore.setItemAsync("user", serializedUser);
}
