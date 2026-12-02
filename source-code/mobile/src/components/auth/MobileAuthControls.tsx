import { useState, type ComponentProps, type ReactNode, type Ref } from "react";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { Link, type Href } from "expo-router";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  TextInput,
  type TextInputProps,
  View,
} from "react-native";

import AppText from "@/components/ui/AppText";
import { useTheme } from "@/hooks/use-theme";
import { colors, spacing, typography } from "@/theme";

const errorOnLight = "#B91C1C";
const errorOnDark = "#FCA5A5";
const iconSize = 20;

interface MobileAuthFieldProps extends TextInputProps {
  ref?: Ref<TextInput>;
  label: string;
  icon: ComponentProps<typeof MaterialCommunityIcons>["name"];
  error?: string;
  helperText?: string;
}

export function MobileAuthPasswordField(props: MobileAuthFieldProps) {
  const [visible, setVisible] = useState(false);
  const { colors: theme } = useTheme();

  return (
    <MobileAuthField
      {...props}
      secureTextEntry={!visible}
      accessory={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${visible ? "Hide" : "Show"} ${props.label.toLowerCase()}`}
          onPress={() => setVisible((current) => !current)}
          style={({ pressed }) => [styles.visibilityButton, pressed && styles.visibilityPressed]}
        >
          <MaterialCommunityIcons
            name={visible ? "eye-off-outline" : "eye-outline"}
            size={iconSize}
            color={theme.textSecondary}
          />
        </Pressable>
      }
    />
  );
}

export function MobileAuthField({
  ref,
  label,
  icon,
  error,
  helperText,
  editable = true,
  onFocus,
  onBlur,
  accessory,
  ...props
}: MobileAuthFieldProps & { accessory?: ReactNode }) {
  const [focused, setFocused] = useState(false);
  const { colors: theme, isDark } = useTheme();
  const fieldBackground = isDark ? theme.surface : theme.background;
  const disabledBackground = isDark ? theme.background : theme.surface;
  const showFocus = focused && editable;

  return (
    <View style={styles.fieldGroup}>
      <AppText variant="bodySmall" style={[styles.fieldLabel, { color: theme.textPrimary }]}>
        {label}
      </AppText>
      <View
        style={[
          styles.field,
          {
            borderColor: error ? (isDark ? errorOnDark : colors.error) : theme.border,
            backgroundColor: editable ? fieldBackground : disabledBackground,
          },
          showFocus && !isDark && !error && styles.focusFill,
          showFocus && (error ? styles.focusedError : styles.focusedField),
        ]}
      >
        <MaterialCommunityIcons name={icon} size={iconSize} color={theme.textSecondary} />
        <TextInput
          {...props}
          ref={ref}
          editable={editable}
          accessibilityLabel={label}
          accessibilityState={{ disabled: !editable }}
          placeholderTextColor={theme.textSecondary}
          underlineColorAndroid="transparent"
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={[styles.input, { color: editable ? theme.textPrimary : theme.textSecondary }]}
        />
        {accessory}
      </View>
      {error ? (
        <AppText accessibilityLiveRegion="polite" variant="bodySmall" style={{ color: isDark ? errorOnDark : errorOnLight }}>
          {error}
        </AppText>
      ) : helperText ? (
        <AppText variant="bodySmall" style={{ color: theme.textSecondary }}>
          {helperText}
        </AppText>
      ) : null}
    </View>
  );
}

export function MobileAuthError({ message }: { message: string }) {
  const { colors: theme, isDark } = useTheme();
  if (!message) return null;

  return (
    <View style={[styles.errorBox, isDark && { backgroundColor: theme.surface }]}>
      <AppText accessibilityLiveRegion="polite" variant="bodySmall" style={{ color: isDark ? errorOnDark : errorOnLight }}>
        {message}
      </AppText>
    </View>
  );
}

export function MobileAuthSubmit({ title, loading, onPress }: {
  title: string;
  loading: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      aria-busy={loading}
      disabled={loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.submit,
        pressed && styles.submitPressed,
        loading && styles.submitDisabled,
      ]}
    >
      <AppText variant="bodySmall" style={[styles.submitLabel, loading && styles.hiddenLabel]}>
        {title}
      </AppText>
      {loading && <ActivityIndicator style={StyleSheet.absoluteFill} color={colors.text.primary} />}
    </Pressable>
  );
}

export function MobileAuthLink({ href, children, alignRight }: {
  href: Href;
  children: string;
  alignRight?: boolean;
}) {
  const { colors: theme } = useTheme();

  return (
    <Link href={href} asChild>
      <Pressable accessibilityRole="link" style={styles.linkTarget}>
        <AppText
          variant="bodySmall"
          style={[styles.link, alignRight && styles.alignRight, { color: theme.textPrimary }]}
        >
          {children}
        </AppText>
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  fieldGroup: { gap: spacing.sm },
  fieldLabel: { fontWeight: "500" },
  field: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    borderWidth: 1,
    borderRadius: 12,
    paddingLeft: spacing.md - 2,
    paddingRight: spacing.xs - 2,
  },
  focusFill: { backgroundColor: colors.brandSurface },
  focusedField: { borderColor: colors.border.focused, boxShadow: `0 0 0 1px ${colors.text.tertiary}` },
  focusedError: { boxShadow: `0 0 0 2px ${colors.border.focused}` },
  input: {
    ...typography.body,
    flex: 1,
    minWidth: 0,
    paddingVertical: spacing.md - 2,
    paddingLeft: 0,
    paddingRight: spacing.sm,
  },
  visibilityButton: {
    width: 48,
    minHeight: 48,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  visibilityPressed: { backgroundColor: `${colors.primary}30` },
  linkTarget: {
    width: "100%",
    minHeight: 48,
    justifyContent: "center",
    paddingVertical: spacing.xs,
  },
  errorBox: {
    backgroundColor: colors.errorBackground,
    borderRadius: 12,
    padding: spacing.sm,
    marginTop: spacing.xs,
  },
  submit: {
    width: "100%",
    minHeight: 56,
    borderRadius: 12,
    backgroundColor: colors.primary,
    justifyContent: "center",
    padding: spacing.md,
    marginTop: spacing.sm,
  },
  submitPressed: { backgroundColor: colors.brandBorder },
  submitDisabled: { backgroundColor: colors.brandSurface },
  submitLabel: {
    color: colors.text.primary,
    fontWeight: "600",
    textAlign: "center",
  },
  hiddenLabel: { opacity: 0 },
  link: {
    fontWeight: "600",
    textAlign: "center",
    textDecorationLine: "underline",
  },
  alignRight: { textAlign: "right" },
});
