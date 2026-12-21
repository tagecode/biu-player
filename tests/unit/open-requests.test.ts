import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { describe, expect, it } from 'vitest'
import { OpenRequestController } from '../../src/main/services/open-requests'

interface FakeWindow extends EventEmitter {
  isDestroyed(): boolean
  webContents: EventEmitter & { isDestroyed(): boolean }
}

function createFakeWindow(): { window: FakeWindow; destroy: () => void } {
  let destroyed = false
  const webContents = new EventEmitter() as EventEmitter & { isDestroyed(): boolean }
  webContents.isDestroyed = () => destroyed
  const window = new EventEmitter() as FakeWindow
  window.isDestroyed = () => destroyed
  Object.defineProperty(window, 'webContents', {
    get() {
      if (destroyed) throw new Error('Object has been destroyed')
      return webContents
    }
  })
  return {
    window,
    destroy: () => {
      destroyed = true
    }
  }
}

describe('OpenRequestController', () => {
  it('detaches cleanly when the window is already destroyed', () => {
    const controller = new OpenRequestController()
    const { window, destroy } = createFakeWindow()
    controller.attach(window as unknown as BrowserWindow)
    destroy()

    expect(() => window.emit('closed')).not.toThrow()
  })

  it('removes listeners when detached from a live window', () => {
    const controller = new OpenRequestController()
    const { window } = createFakeWindow()
    controller.attach(window as unknown as BrowserWindow)
    expect(window.webContents.listenerCount('did-start-loading')).toBe(1)

    controller.detach()
    expect(window.webContents.listenerCount('did-start-loading')).toBe(0)
  })
})
