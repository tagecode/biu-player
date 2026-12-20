import type { Session } from 'electron'

const ALLOWED_LOCAL_PROTOCOLS = new Set([
  'file:',
  'data:',
  'blob:',
  'devtools:',
  'chrome:',
  'chrome-extension:',
  'about:'
])

const NETWORK_PROTOCOLS = new Set(['http:', 'https:', 'ws:', 'wss:', 'ftp:'])
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

export const OFFLINE_CHROMIUM_SWITCHES = [
  'disable-background-networking',
  'disable-component-update',
  'disable-sync',
  'disable-domain-reliability',
  'no-pings',
  'disable-client-side-phishing-detection'
] as const

export function isAllowedRequestUrl(rawUrl: string, isDev: boolean): boolean {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return false
  }

  if (ALLOWED_LOCAL_PROTOCOLS.has(url.protocol)) return true
  if (!NETWORK_PROTOCOLS.has(url.protocol)) return false
  if (!isDev) return false
  return LOOPBACK_HOSTS.has(url.hostname.toLowerCase())
}

/**
 * Blocks network traffic at the Chromium request layer. Development builds
 * may still reach the local Vite server, while every packaged request is
 * restricted to local resources.
 */
export function installNetworkGuard(
  targetSession: Pick<Session, 'webRequest'>,
  isDev: boolean,
  onBlocked?: (url: string) => void
): void {
  targetSession.webRequest.onBeforeRequest((details, callback) => {
    const allowed = isAllowedRequestUrl(details.url, isDev)
    if (!allowed) onBlocked?.(details.url)
    callback({ cancel: !allowed })
  })
}

export function installOfflineSwitches(target: {
  appendSwitch: (switchName: string, value?: string) => void
}): void {
  for (const switchName of OFFLINE_CHROMIUM_SWITCHES) {
    target.appendSwitch(switchName)
  }
}
