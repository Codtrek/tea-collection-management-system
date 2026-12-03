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

/** POST /auth/mobile/register: the owner waits for the factory to verify them. */
export interface RegisterResult {
  status: "pending";
  message: string;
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

export async function loginAgent(
  phone: string,
  password: string,
): Promise<AgentLoginResult> {
  return apiRequest<AgentLoginResult>("/auth/agent/login", {
    method: "POST",
    body: JSON.stringify({ phone, password }),
  });
}

export async function validateAgentSession(
  accessToken: string,
): Promise<AgentSessionResult> {
  return apiRequest<AgentSessionResult>("/auth/agent/session", {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
}

export async function changeAgentPassword(
  accessToken: string,
  currentPassword: string,
  newPassword: string,
): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>("/auth/agent/change-password", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export async function register(
  name: string,
  phoneNumber: string,
  nic: string,
  password: string,
  confirmPassword: string
) {

  // pending until the factory verifies the owner: no token comes back
  return apiRequest<RegisterResult>("/auth/mobile/register", {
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
