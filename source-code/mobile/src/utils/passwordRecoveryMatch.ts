import type { PasswordRecoveryUserType } from "@/utils/passwordRecovery";

export interface RecoveryMockUser {
  id: string;
  nic: string;
  phoneNumber: string;
  userType: PasswordRecoveryUserType;
}

// Frontend-only mock user records for password recovery verification.
export const RECOVERY_MOCK_USERS: readonly RecoveryMockUser[] = [
  {
    id: "mock-owner-1",
    nic: "199512345678",
    phoneNumber: "0712345678",
    userType: "estate-owner",
  },
  {
    id: "mock-owner-2",
    nic: "921234567V",
    phoneNumber: "0771234567",
    userType: "estate-owner",
  },
  {
    id: "mock-manager-1",
    nic: "198823456789",
    phoneNumber: "0769876543",
    userType: "estate-manager",
  },
  {
    id: "mock-collector-1",
    nic: "940987654X",
    phoneNumber: "0755551234",
    userType: "collection-agent",
  },
];

export function normalizeRecoveryNic(value: string): string {
  return value.replace(/\s+/g, "").trim().toUpperCase();
}

export function getRecoveryNicError(value: string): string | undefined {
  const normalizedNIC = normalizeRecoveryNic(value);

  if (!normalizedNIC) {
    return "Enter your NIC number.";
  }

  if (!/^(?:\d{12}|\d{9}[VX])$/.test(normalizedNIC)) {
    return "Enter a valid old or new NIC number.";
  }

  return undefined;
}

export function normalizeRecoveryPhone(value: string): string {
  const cleaned = value.replace(/[\s()-]/g, "").trim();

  if (cleaned.startsWith("+94")) {
    return `0${cleaned.slice(3)}`;
  }

  if (cleaned.startsWith("94") && cleaned.length === 11) {
    return `0${cleaned.slice(2)}`;
  }

  return cleaned;
}

export function findRecoveryUserMatch(
  nicInput: string,
  phoneInput: string,
): RecoveryMockUser | undefined {
  const normalizedNic = normalizeRecoveryNic(nicInput);
  const normalizedPhone = normalizeRecoveryPhone(phoneInput);

  return RECOVERY_MOCK_USERS.find(
    (user) =>
      normalizeRecoveryNic(user.nic) === normalizedNic &&
      normalizeRecoveryPhone(user.phoneNumber) === normalizedPhone,
  );
}
