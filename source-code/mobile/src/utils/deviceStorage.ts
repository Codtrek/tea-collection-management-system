import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

/**
 * Small values kept on this device: the phone's secure storage, or the browser's storage on web.
 * The only file that knows which of the two is in use.
 */
export async function getStoredValue(key: string): Promise<string | null> {
  return Platform.OS === "web" ? localStorage.getItem(key) : SecureStore.getItemAsync(key);
}

export async function setStoredValue(key: string, value: string): Promise<void> {
  if (Platform.OS === "web") {
    localStorage.setItem(key, value);
    return;
  }

  await SecureStore.setItemAsync(key, value);
}

export async function removeStoredValue(key: string): Promise<void> {
  if (Platform.OS === "web") {
    localStorage.removeItem(key);
    return;
  }

  await SecureStore.deleteItemAsync(key);
}
