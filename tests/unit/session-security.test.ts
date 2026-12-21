import { beforeEach, describe, expect, it, vi } from 'vitest'

const sessionMock = vi.hoisted(() => ({
  setPermissionRequestHandler: vi.fn(),
  setPermissionCheckHandler: vi.fn(),
  webRequest: {
    onBeforeRequest: vi.fn(),
    onHeadersReceived: vi.fn()
  }
}))

const logMock = vi.hoisted(() => ({ warn: vi.fn() }))
const toolkitMock = vi.hoisted(() => ({ dev: false }))

vi.mock('electron', () => ({
  session: { defaultSession: sessionMock }
}))

vi.mock('electron-log/main', () => ({
  default: logMock
}))

vi.mock('@electron-toolkit/utils', () => ({
  is: {
    get dev() {
      return toolkitMock.dev
    }
  }
}))

type PermissionRequestHandler = (
  webContents: unknown,
  permission: string,
  callback: (granted: boolean) => void
) => void

describe('session security configuration', () => {
  beforeEach(() => {
    toolkitMock.dev = false
    vi.clearAllMocks()
    vi.resetModules()
  })

  it('denies permissions, blocks network requests and applies a production CSP', async () => {
    const { configureSessionSecurity } = await import('../../src/main/security/session')
    configureSessionSecurity()

    const requestHandler = sessionMock.setPermissionRequestHandler.mock
      .calls[0]?.[0] as PermissionRequestHandler
    const granted = vi.fn()
    requestHandler(null, 'media', granted)
    expect(granted).toHaveBeenCalledWith(false)

    const checkHandler = sessionMock.setPermissionCheckHandler.mock.calls[0]?.[0] as () => boolean
    expect(checkHandler()).toBe(false)

    const beforeRequest = sessionMock.webRequest.onBeforeRequest.mock.calls[0]?.[0] as (
      details: { url: string },
      callback: (result: { cancel: boolean }) => void
    ) => void
    const blocked = vi.fn()
    beforeRequest({ url: 'https://example.com/' }, blocked)
    expect(blocked).toHaveBeenCalledWith({ cancel: true })
    expect(logMock.warn).toHaveBeenCalledWith('Blocked outbound network request', {
      url: 'https://example.com/'
    })

    const onHeadersReceived = sessionMock.webRequest.onHeadersReceived.mock.calls[0]?.[0] as (
      details: { responseHeaders: Record<string, string[]> },
      callback: (response: { responseHeaders: Record<string, string[]> }) => void
    ) => void
    const response = vi.fn()
    onHeadersReceived({ responseHeaders: { 'X-Test': ['1'] } }, response)
    const headers = response.mock.calls[0]?.[0].responseHeaders as Record<string, string[]>
    const csp = headers['Content-Security-Policy']?.[0] ?? ''
    expect(csp).toContain("script-src 'self'")
    expect(csp).toContain("connect-src 'none'")
    expect(csp).not.toContain('localhost')
    expect(headers['X-Test']).toEqual(['1'])
  })

  it('allows the Vite React Fast Refresh preamble in development', async () => {
    toolkitMock.dev = true
    const { configureSessionSecurity } = await import('../../src/main/security/session')
    configureSessionSecurity()

    const onHeadersReceived = sessionMock.webRequest.onHeadersReceived.mock.calls[0]?.[0] as (
      details: { responseHeaders: Record<string, string[]> },
      callback: (response: { responseHeaders: Record<string, string[]> }) => void
    ) => void
    const response = vi.fn()
    onHeadersReceived({ responseHeaders: {} }, response)

    const headers = response.mock.calls[0]?.[0].responseHeaders as Record<string, string[]>
    const csp = headers['Content-Security-Policy']?.[0] ?? ''
    expect(csp).toContain("script-src 'self' 'unsafe-inline'")
    expect(csp).toContain("connect-src 'self' ws://localhost:* http://localhost:*")
    expect(csp).not.toContain("connect-src 'none'")
  })
})
