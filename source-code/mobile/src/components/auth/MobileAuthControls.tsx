import { useState, type ComponentProps, type ReactNode, type Ref } from "react";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { Link, type Href } from "expo-router";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  TextInput,
  type TextInputProps,
  useWindowDimensions,
  View,
} from "react-native";

import { getAuthPalette } from "@/components/auth/authTheme";
import AppText from "@/components/ui/AppText";
import { useTheme } from "@/hooks/use-theme";
import { spacing, typography } from "@/theme";

const iconSize = 20;

interface MobileAuthFieldProps extends TextInputProps {
  ref?: Ref<TextInput>;
  label: string;
  icon: ComponentProps<typeof MaterialCommunityIcons>["name"];
  error?: string;
  helperText?: string;
  feedbackLines?: number;
  prefix?: string;
}

export function MobileAuthPasswordField(props: MobileAuthFieldProps) {
  const [visible, setVisible] = useState(false);
  const { isDark } = useTheme();
  const palette = getAuthPalette(isDark);

  return (
    <MobileAuthField
      {...props}
      secureTextEntry={!visible}
      accessory={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${visible ? "Hide" : "Show"} ${props.label.toLowerCase()}`}
          onPress={() => setVisible((current) => !current)}
          style={({ pressed }) => [
            styles.visibilityButton,
            pressed && { backgroundColor: `${palette.primary}24` },
          ]}
        >
          <MaterialCommunityIcons
            name={visible ? "eye-off-outline" : "eye-outline"}
            size={iconSize}
            color={palette.icon}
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
  feedbackLines,
  prefix,
  editable = true,
  onFocus,
  onBlur,
  accessory,
  ...props
}: MobileAuthFieldProps & { accessory?: ReactNode }) {
  const [focused, setFocused] = useState(false);
  const { isDark } = useTheme();
  const palette = getAuthPalette(isDark);
  const showFocus = focused && editable;
  const fieldBackground = !editable
    ? palette.surfaceDisabled
    : showFocus && !error
      ? palette.surfaceFocused
      : palette.surface;
  const borderColor = error
    ? palette.error
    : showFocus
      ? palette.borderFocused
      : palette.border;

  return (
    <View style={styles.fieldGroup}>
      <AppText variant="bodySmall" style={[styles.fieldLabel, { color: palette.textLabel }]}>
        {label}
      </AppText>
      <View
        style={[
          styles.field,
          {
            borderColor,
            backgroundColor: fieldBackground,
          },
          showFocus && {
            boxShadow: `0 0 0 1px ${error ? palette.error : palette.borderFocused}`,
          },
        ]}
      >
        <MaterialCommunityIcons
          name={icon}
          size={iconSize}
          color={showFocus && !error ? palette.primary : palette.icon}
        />
        {prefix && (
          <AppText accessible={false} style={{ color: palette.textPrimary }}>
            {prefix}
          </AppText>
        )}
        <TextInput
          {...props}
          ref={ref}
          editable={editable}
          accessibilityLabel={label}
          accessibilityState={{ disabled: !editable }}
          placeholderTextColor={palette.placeholder}
          underlineColorAndroid="transparent"
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={[styles.input, { color: editable ? palette.textPrimary : palette.textSecondary }]}
        />
        {accessory}
      </View>
      {(error || helperText || feedbackLines) ? (
        <MobileAuthFeedback
          message={error || helperText}
          isError={Boolean(error)}
          minLines={feedbackLines}
        />
      ) : null}
    </View>
  );
}

export function MobileAuthFeedback({ message, isError, minLines = 0 }: {
  message?: string;
  isError?: boolean;
  minLines?: number;
}) {
  const { isDark } = useTheme();
  const palette = getAuthPalette(isDark);
  const color = isError ? palette.error : palette.textSecondary;
  const { fontScale } = useWindowDimensions();

  return (
    <View style={minLines ? { minHeight: minLines * typography.bodySmall.lineHeight * fontScale } : undefined}>
      {message ? (
        <AppText
          accessibilityLiveRegion={isError ? "polite" : undefined}
          variant="bodySmall"
          style={{ color }}
        >
          {message}
        </AppText>
      ) : null}
    </View>
  );
}

export function MobileAuthError({ message }: { message: string }) {
  const { isDark } = useTheme();
  const palette = getAuthPalette(isDark);
  if (!message) return null;

  return (
    <View style={[styles.errorBox, { backgroundColor: palette.errorBackground }]}>
      <AppText accessibilityLiveRegion="polite" variant="bodySmall" style={{ color: palette.error }}>
        {message}
      </AppText>
    </View>
  );
}

export function MobileAuthSubmit({ title, loading = false, disabled = false, onPress }: {
  title: string;
  loading?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { isDark } = useTheme();
  const palette = getAuthPalette(isDark);
  const inactive = loading || disabled;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      aria-busy={loading}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.submit,
        {
          backgroundColor: inactive
            ? palette.primaryDisabled
            : pressed
              ? palette.primaryPressed
              : palette.primary,
          shadowColor: palette.buttonShadow,
          shadowOpacity: inactive ? 0 : isDark ? 0.35 : 0.2,
          elevation: inactive ? 0 : 4,
        },
      ]}
    >
      <AppText
        style={[
          styles.submitLabel,
          { color: inactive ? palette.primaryDisabledText : palette.primaryText },
          loading && styles.hiddenLabel,
        ]}
      >
        {title}
      </AppText>
      {loading && <ActivityIndicator style={StyleSheet.absoluteFill} color={palette.primaryText} />}
    </Pressable>
  );
}

export function MobileAuthAction({ title, disabled = false, onPress }: {
  title: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { isDark } = useTheme();
  const palette = getAuthPalette(isDark);

  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={styles.linkTarget}>
      <AppText
        variant="bodySmall"
        style={[
          disabled ? styles.centeredText : styles.link,
          { color: disabled ? palette.textSecondary : palette.link },
        ]}
      >
        {title}
      </AppText>
    </Pressable>
  );
}

export function MobileAuthLink({ href, children, alignRight }: {
  href: Href;
  children: string;
  alignRight?: boolean;
}) {
  const { isDark } = useTheme();
  const palette = getAuthPalette(isDark);

  return (
    <Link href={href} asChild>
      <Pressable accessibilityRole="link" style={styles.linkTarget}>
        <AppText
          variant="bodySmall"
          style={[styles.link, alignRight && styles.alignRight, { color: palette.link }]}
        >
          {children}
        </AppText>
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  fieldGroup: { gap: spacing.xs + 2 },
  fieldLabel: { fontWeight: "600" },
  field: {
    minHeight: 54,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    borderWidth: 1.25,
    borderRadius: 14,
    paddingLeft: spacing.md - 2,
    paddingRight: spacing.xs - 2,
  },
  input: {
    ...typography.body,
    flex: 1,
    minWidth: 0,
    paddingVertical: spacing.md - 3,
    paddingLeft: 0,
    paddingRight: spacing.sm,
  },
  visibilityButton: {
    width: 44,
    minHeight: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  linkTarget: {
    width: "100%",
    minHeight: 44,
    justifyContent: "center",
    paddingVertical: spacing.xs,
  },
  errorBox: {
    borderRadius: 14,
    padding: spacing.sm + 2,
    marginTop: spacing.xs,
  },
  submit: {
    width: "100%",
    minHeight: 52,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 27,
    justifyContent: "center",
    marginTop: spacing.md,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 5 },
  },
  submitLabel: {
    width: "100%",
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "700",
    textAlign: "center",
  },
  hiddenLabel: { opacity: 0 },
  link: {
    fontWeight: "600",
    textAlign: "center",
    textDecorationLine: "underline",
  },
  alignRight: { textAlign: "right" },
  centeredText: { textAlign: "center" },
});
