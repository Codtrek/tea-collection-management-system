export function normalizePasswordRecoveryNic(value: string): string {
  return value.replace(/\s+/g, "").trim().toUpperCase();
}

export function getPasswordRecoveryNicError(value: string): string | undefined {
  const nic = normalizePasswordRecoveryNic(value);

  if (!nic) {
    return "Enter your NIC number.";
  }

  if (!/^(?:\d{12}|\d{9}[VX])$/.test(nic)) {
    return "Enter a valid old or new NIC number.";
  }

  return undefined;
}
