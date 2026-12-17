const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3001'

export class AdminApiError extends Error {
  readonly status: number
  readonly code?: string

  constructor(
    status: number,
    message: string,
    code?: string,
  ) {
    super(message)
    this.name = 'AdminApiError'
    this.status = status
    this.code = code
  }
}

export async function adminApi<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  let response: Response
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...init,
      headers,
      credentials: 'include',
    })
  } catch {
    throw new AdminApiError(
      0,
      `Unable to reach the admin API at ${API_URL}. Check the server and try again.`,
    )
  }

  const text = await response.text()
  let body: unknown
  if (text) {
    try {
      body = JSON.parse(text) as unknown
    } catch {
      body = text
    }
  }

  if (!response.ok) {
    const record =
      typeof body === 'object' && body !== null
        ? (body as Record<string, unknown>)
        : null
    const rawMessage = record?.message
    const message = Array.isArray(rawMessage)
      ? rawMessage.filter((item): item is string => typeof item === 'string').join(' ')
      : typeof rawMessage === 'string'
        ? rawMessage
        : response.statusText || 'The request failed.'
    throw new AdminApiError(
      response.status,
      message,
      typeof record?.code === 'string' ? record.code : undefined,
    )
  }

  return body as T
}
