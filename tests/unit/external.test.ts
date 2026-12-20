import { beforeEach, describe, expect, it, vi } from 'vitest'

const shellMock = vi.hoisted(() => ({ openExternal: vi.fn() }))

vi.mock('electron', () => ({
  shell: shellMock
}))

describe('external URL guard', () => {
  beforeEach(() => {
    shellMock.openExternal.mockClear()
  })

  it('allows only https URLs', async () => {
    const { isSafeExternalUrl } = await import('../../src/main/security/external')

    expect(isSafeExternalUrl('https://example.com/docs')).toBe(true)
    expect(isSafeExternalUrl('http://example.com')).toBe(false)
    expect(isSafeExternalUrl('file:///etc/passwd')).toBe(false)
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false)
    expect(isSafeExternalUrl('data:text/html,<h1>x</h1>')).toBe(false)
    expect(isSafeExternalUrl('not a url')).toBe(false)
  })

  it('opens only safe URLs and reports whether the shell was called', async () => {
    const { openExternalUrl } = await import('../../src/main/security/external')

    await expect(openExternalUrl('https://example.com')).resolves.toBe(true)
    expect(shellMock.openExternal).toHaveBeenCalledWith('https://example.com')

    await expect(openExternalUrl('javascript:alert(1)')).resolves.toBe(false)
    expect(shellMock.openExternal).toHaveBeenCalledTimes(1)
  })
})
