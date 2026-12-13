export interface AuthPalette {
  background: string;
  surface: string;
  surfaceDisabled: string;
  surfaceFocused: string;
  border: string;
  borderDigit: string;
  borderFocused: string;
  textPrimary: string;
  textSecondary: string;
  textLabel: string;
  placeholder: string;
  icon: string;
  wordmarkTint: string;
  primary: string;
  primaryPressed: string;
  primaryDisabled: string;
  primaryDisabledText: string;
  primaryText: string;
  buttonShadow: string;
  link: string;
  error: string;
  errorBackground: string;
  confirmationBackground: string;
  confirmationIcon: string;
}

const lightAuthPalette: AuthPalette = {
  background: "#F9FCF9",
  surface: "#FFFFFF",
  surfaceDisabled: "#F3F7F4",
  surfaceFocused: "#EDF8F1",
  border: "#D6E5DA",
  borderDigit: "#8FC9A5",
  borderFocused: "#4ACA80",
  textPrimary: "#111C15",
  textSecondary: "#66736A",
  textLabel: "#111C15",
  placeholder: "#7C8A80",
  icon: "#66736A",
  wordmarkTint: "#111C15",
  primary: "#4ACA80",
  primaryPressed: "#3AB870",
  primaryDisabled: "#D6E5DA",
  primaryDisabledText: "#66736A",
  primaryText: "#102318",
  buttonShadow: "#1B8B4C",
  link: "#1B8B4E",
  error: "#B91C1C",
  errorBackground: "#FEE2E2",
  confirmationBackground: "#EDF8F1",
  confirmationIcon: "#1B8B4E",
};

const darkAuthPalette: AuthPalette = {
  background: "#0D1410",
  surface: "#142019",
  surfaceDisabled: "#101914",
  surfaceFocused: "#182920",
  border: "#25362C",
  borderDigit: "#3B5947",
  borderFocused: "#4ACA80",
  textPrimary: "#F2F7F4",
  textSecondary: "#A6B5AC",
  textLabel: "#DCE6E0",
  placeholder: "#7D8F84",
  icon: "#93A69B",
  wordmarkTint: "#F2F7F4",
  primary: "#4ACA80",
  primaryPressed: "#3AB870",
  primaryDisabled: "#1B2E23",
  primaryDisabledText: "#6D8476",
  primaryText: "#0B1B12",
  buttonShadow: "#000000",
  link: "#5CE092",
  error: "#FCA5A5",
  errorBackground: "#2A1619",
  confirmationBackground: "#182920",
  confirmationIcon: "#4ACA80",
};

export function getAuthPalette(isDark: boolean): AuthPalette {
  return isDark ? darkAuthPalette : lightAuthPalette;
}
