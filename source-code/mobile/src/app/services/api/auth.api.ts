import { apiRequest } from "./client";

export type MobileLoginResult = LoginResult | AgentLoginResult;

export interface PublicUser {
  id: string;
  name: string;
  role: string;
  phone: string;
  factory?: string;
  estate?: string;
}

export interface LoginResult {
  accessToken: string;
  user: PublicUser;
}

export interface AgentLoginResult {
  accessToken: string;
  agent: AgentProfile;
  mustChangePassword: boolean;
}

export interface AgentProfile {
  id: number;
  name: string;
  phone: string;
  role: string;
}

export interface AgentSessionResult {
  agent: AgentProfile;
  mustChangePassword: boolean;
}

export interface PasswordResetVerification {
  resetToken: string;
  expiresInSeconds: number;
}

export interface PasswordResetRequestResult {
  accepted: boolean;
  message: string;
}

export async function login(
  phone: string,
  password: string,
): Promise<MobileLoginResult> {
  return apiRequest<MobileLoginResult>("/auth/mobile/login", {
    method: "POST",
    body: JSON.stringify({
      phone,
      password,
    }),
  });
}

export async function requestPasswordReset(
  phone: string,
  nic: string,
): Promise<PasswordResetRequestResult> {
  return apiRequest<PasswordResetRequestResult>(
    "/auth/mobile/password-reset/request",
    {
      method: "POST",
      body: JSON.stringify({ phone, nic }),
    },
  );
}

export async function verifyPasswordReset(
  phone: string,
  otp: string,
): Promise<PasswordResetVerification> {
  return apiRequest<PasswordResetVerification>(
    "/auth/mobile/password-reset/verify",
    {
      method: "POST",
      body: JSON.stringify({ phone, otp }),
    },
  );
}

export async function confirmPasswordReset(
  phone: string,
  resetToken: string,
  newPassword: string,
  confirmPassword: string,
): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>("/auth/mobile/password-reset/confirm", {
    method: "POST",
    body: JSON.stringify({ phone, resetToken, newPassword, confirmPassword }),
  });
}

/**
 * `apiRequest` that gives up after `timeoutMs`. A phone with a weak signal, or a server that
 * doesn't answer, can otherwise keep a request waiting for minutes.
 */
async function apiRequestWithin<T>(
  timeoutMs: number,
  endpoint: string,
  options: RequestInit,
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await apiRequest<T>(endpoint, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

/** The app waits for this on start, so it must not wait for long. */
export async function validateAgentSession(
  accessToken: string,
): Promise<AgentSessionResult> {
  return apiRequestWithin<AgentSessionResult>(10_000, "/auth/agent/session", {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
}

export async function changeAgentPassword(
  accessToken: string,
  newPassword: string,
): Promise<{ ok: true; accessToken: string }> {
  return apiRequest<{ ok: true; accessToken: string }>("/auth/agent/change-password", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ newPassword }),
  });
}

/** Ends the agent's session on the server, on every device. Gives up after a few seconds. */
export async function logoutAgent(accessToken: string): Promise<void> {
  await apiRequestWithin<{ ok: true }>(5_000, "/auth/agent/logout", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}

export async function register(
  name: string,
  phoneNumber: string,
  nic: string,
  password: string,
  confirmPassword: string
) {

  return apiRequest<LoginResult>("/auth/mobile/register", {
    method: "POST",
    body: JSON.stringify({
      name,
      phone: phoneNumber,
      nic,
      password,
      confirmPassword
    }),
  });
}
