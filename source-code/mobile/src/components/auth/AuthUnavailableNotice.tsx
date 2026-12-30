import { Pressable, StyleSheet, Text, View } from "react-native";

/** Shown when a session is saved but the server couldn't be reached to check it. */
export default function AuthUnavailableNotice({
  onRetry,
  onSignIn,
}: {
  onRetry: () => void;
  onSignIn: () => void;
}) {
  return (
    <View style={styles.notice}>
      <Text style={styles.title}>Unable to verify your sign-in</Text>
      <Text style={styles.message}>
        Your saved sign-in was kept, but the server could not be reached. Connect and try again.
      </Text>
      <Pressable accessibilityRole="button" onPress={onRetry}>
        <Text style={styles.action}>Try again</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={onSignIn}>
        <Text style={styles.action}>Go to sign in</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    padding: 24,
    backgroundColor: "#F7FAF8",
  },
  title: {
    color: "#193322",
    fontSize: 18,
    fontWeight: "700",
    textAlign: "center",
  },
  message: {
    color: "#52645A",
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
  },
  action: {
    color: "#1D6839",
    fontSize: 15,
    fontWeight: "700",
    padding: 8,
  },
});
