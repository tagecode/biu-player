import { describe, expect, it, vi } from 'vitest'
import {
  installNetworkGuard,
  installOfflineSwitches,
  isAllowedRequestUrl,
  OFFLINE_CHROMIUM_SWITCHES
} from '../../src/main/security/network-guard'

type Listener = (
  details: { url: string },
  callback: (response: { cancel?: boolean }) => void
) => void

describe('isAllowedRequestUrl', () => {
  it('allows local application resources in production', () => {
    for (const url of [
      'file:///opt/biu/index.html',
      'data:image/png;base64,abc',
      'blob:https://example.invalid/123',
      'devtools://devtools/bundled/inspector.html',
      'about:blank'
    ]) {
      expect(isAllowedRequestUrl(url, false)).toBe(true)
    }
  })

  it('blocks every network protocol in production', () => {
    for (const url of [
      'http://localhost:5173',
      'https://example.com/update.json',
      'ws://localhost:5173',
      'wss://example.com/socket',
      'ftp://example.com/song.flac'
    ]) {
      expect(isAllowedRequestUrl(url, false)).toBe(false)
    }
  })

  it('allows only loopback network traffic in development', () => {
    for (const url of [
      'http://localhost:5173/',
      'http://127.0.0.1:5173/',
      'http://[::1]:5173/',
      'ws://localhost:5173/hmr'
    ]) {
      expect(isAllowedRequestUrl(url, true)).toBe(true)
    }

    for (const url of [
      'https://example.com/',
      'http://example.com/',
      'http://192.168.1.10/',
      'ws://10.0.0.2/socket'
    ]) {
      expect(isAllowedRequestUrl(url, true)).toBe(false)
    }
  })

  it('rejects malformed and non-network URLs', () => {
    expect(isAllowedRequestUrl('not a url', true)).toBe(false)
    expect(isAllowedRequestUrl('mailto:user@example.com', true)).toBe(false)
    expect(isAllowedRequestUrl('ftp://example.com/file', true)).toBe(false)
  })
})

describe('installNetworkGuard', () => {
  it('cancels blocked requests and reports them', () => {
    const listener = installFakeListener()
    const blocked = vi.fn()
    installNetworkGuard(
      {
        webRequest: {
          onBeforeRequest: (candidate: Listener) => listener.set(candidate)
        }
      } as never,
      false,
      blocked
    )

    const response = runListener('https://example.com/update.json', listener.get())
    expect(response).toEqual({ cancel: true })
    expect(blocked).toHaveBeenCalledWith('https://example.com/update.json')
  })

  it('keeps allowed local resources untouched', () => {
    const listener = installFakeListener()
    const blocked = vi.fn()
    installNetworkGuard(
      {
        webRequest: {
          onBeforeRequest: (candidate: Listener) => listener.set(candidate)
        }
      } as never,
      false,
      blocked
    )

    const response = runListener('file:///opt/biu/index.html', listener.get())
    expect(response).toEqual({ cancel: false })
    expect(blocked).not.toHaveBeenCalled()
  })
})

describe('installOfflineSwitches', () => {
  it('adds every background-network Chromium switch', () => {
    const appendSwitch = vi.fn()
    installOfflineSwitches({ appendSwitch })

    expect(appendSwitch).toHaveBeenCalledTimes(OFFLINE_CHROMIUM_SWITCHES.length)
    for (const name of OFFLINE_CHROMIUM_SWITCHES) {
      expect(appendSwitch).toHaveBeenCalledWith(name)
    }
  })
})

function installFakeListener(): { set: (listener: Listener) => void; get: () => Listener } {
  let listener: Listener | null = null
  return {
    set: (next) => {
      listener = next
    },
    get: () => {
      if (!listener) throw new Error('Network guard did not register a listener')
      return listener
    }
  }
}

function runListener(url: string, listener: Listener): { cancel?: boolean } {
  let response: { cancel?: boolean } | null = null
  listener({ url }, (next) => {
    response = next
  })
  if (response === null) throw new Error('Network guard did not invoke the callback')
  return response
}
