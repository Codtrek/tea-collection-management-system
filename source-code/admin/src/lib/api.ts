/*
  Typed fetch wrapper — the portal's one seam onto the NestJS API. Attaches the
  JWT, throws a typed ApiError on failure, and notifies AuthContext on a 401 so
  the session can be torn down. Every service module (`src/services/*.ts`) goes
  through this instead of calling `fetch` directly.
*/

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3001'
const TOKEN_KEY = 'harboost.token'

export class ApiError extends Error {
  status: number
  /** machine-readable reason, when the server sends one (e.g. PASSWORD_CHANGE_REQUIRED) */
  code?: string
  /** 429 only: seconds the server asks us to wait (its Retry-After* headers) */
  retryAfter?: number
  /** the parsed error body, for refusals that carry more than a message (e.g. a list of blockers) */
  body?: unknown

  constructor(status: number, message: string, code?: string, retryAfter?: number, body?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.retryAfter = retryAfter
    this.body = body
  }
}

/**
 * Seconds to wait before retrying, from the throttler's headers. It names the header after the
 * limit that fired (`Retry-After-medium: 60`); several can come at once, so the longest wins.
 * Undefined when there is none, or none is a number.
 */
export function retryAfterSeconds(headers: Headers): number | undefined {
  let longest: number | undefined
  headers.forEach((value, name) => {
    if (!name.toLowerCase().startsWith('retry-after')) return
    const seconds = Number(value)
    if (Number.isFinite(seconds) && seconds >= 0) longest = Math.max(longest ?? 0, seconds)
  })
  return longest
}

/** The server refuses everything but /auth/me and change-password while a temporary password is in use. */
export const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED'

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token)
  else localStorage.removeItem(TOKEN_KEY)
}

let onUnauthorized: ((code: string | undefined, message: string) => void) | null = null
let onForbidden: ((code: string | undefined) => void) | null = null

/**
 * Registered once by AuthContext so a 401 anywhere logs the session out. It gets the server's
 * code and message (e.g. SESSION_IDLE "Signed out after 60 minutes of inactivity."), so the
 * sign-in page can say why. A refused sign-in itself (/auth/login) isn't a session ending.
 */
export function setUnauthorizedHandler(handler: (code: string | undefined, message: string) => void): void {
  onUnauthorized = handler
}

/**
 * Registered once by AuthContext: a 403 means the user's access changed under them (a permission
 * was reduced, or a temporary password must be changed) — AuthContext re-reads /auth/me so the
 * UI matches what the server now allows.
 */
export function setForbiddenHandler(handler: (code: string | undefined) => void): void {
  onForbidden = handler
}

async function request(path: string, init: RequestInit): Promise<Response> {
  const token = getToken()
  const headers = new Headers(init.headers)
  // a FormData body (a file upload) sets its own multipart boundary
  if (!(init.body instanceof FormData)) headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)

  let res: Response
  try {
    res = await fetch(`${API_URL}${path}`, { ...init, headers })
  } catch {
    // fetch rejects at the network layer (server down, DNS, CORS) — surface it as a
    // typed ApiError so callers' `instanceof ApiError` handling gives a clear message.
    throw new ApiError(0, `Unable to reach the server at ${API_URL}. Please make sure the backend is running and try again.`)
  }

  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null)
    const message =
      body && typeof body === 'object' && 'message' in body && typeof body.message === 'string'
        ? body.message
        : res.statusText
    const code =
      body && typeof body === 'object' && 'code' in body && typeof body.code === 'string' ? body.code : undefined
    if (res.status === 401 && path !== '/auth/login') onUnauthorized?.(code, message)
    if (res.status === 403 && path !== '/auth/me') onForbidden?.(code)
    throw new ApiError(res.status, message, code, res.status === 429 ? retryAfterSeconds(res.headers) : undefined, body ?? undefined)
  }

  return res
}

/** A file answer (e.g. a bank payment file), read whole into memory. */
export async function apiBlob(path: string, init: RequestInit = {}): Promise<Blob> {
  return (await request(path, init)).blob()
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await request(path, init)
  // A void endpoint (e.g. markAttendance) returns 201/200 with an empty body;
  // calling res.json() on that throws "Unexpected end of JSON input". Read as
  // text first and only parse when a body is actually present.
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

/**
 * The message to show when a page couldn't load: the server's own words for a refusal the user can
 * act on (a 400 or 409, e.g. "Set the leaf price first (Factory Setup → Grade rates)."), otherwise
 * the page's general fallback.
 */
export function loadErrorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError && (error.status === 400 || error.status === 409) && error.message
    ? error.message
    : fallback
}
