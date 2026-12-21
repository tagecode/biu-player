import type { BrowserWindow } from 'electron'
import { IPC } from '@shared/ipc'
import type { AppOpenRequest, OpenRequestAction } from '@shared/types'

export class OpenRequestController {
  private readonly pending = new Map<number, AppOpenRequest>()
  private readonly sent = new Set<number>()
  private nextId = 1
  private rendererReady = false
  private window: BrowserWindow | null = null
  private detachWindow: (() => void) | null = null

  attach(window: BrowserWindow): void {
    this.detach()
    this.window = window
    this.rendererReady = false
    this.sent.clear()

    const onStartLoading = (): void => {
      this.rendererReady = false
      this.sent.clear()
    }
    const onClosed = (): void => {
      this.detach()
    }

    window.webContents.on('did-start-loading', onStartLoading)
    window.once('closed', onClosed)
    this.detachWindow = () => {
      if (window.isDestroyed()) {
        return
      }
      if (!window.webContents.isDestroyed()) {
        window.webContents.removeListener('did-start-loading', onStartLoading)
      }
      window.removeListener('closed', onClosed)
    }
  }

  detach(): void {
    this.detachWindow?.()
    this.detachWindow = null
    this.window = null
    this.rendererReady = false
    this.sent.clear()
  }

  setRendererReady(ready: boolean): void {
    this.rendererReady = ready
    if (ready) {
      this.flush()
    } else {
      this.sent.clear()
    }
  }

  push(paths: string[], action: OpenRequestAction = 'play'): void {
    const valid = paths.filter((path) => typeof path === 'string' && path.trim().length > 0)
    if (valid.length === 0) return

    const request: AppOpenRequest = {
      id: this.nextId++,
      paths: valid,
      action
    }
    this.pending.set(request.id, request)
    if (this.rendererReady) {
      this.send(request)
    }
  }

  acknowledge(id: number): void {
    this.pending.delete(id)
    this.sent.delete(id)
  }

  private flush(): void {
    if (!this.rendererReady) return
    for (const request of this.pending.values()) {
      if (!this.sent.has(request.id)) {
        this.send(request)
      }
    }
  }

  private send(request: AppOpenRequest): void {
    const window = this.window
    if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return
    try {
      window.webContents.send(IPC.appOpenRequest, request)
      this.sent.add(request.id)
    } catch {
      this.sent.delete(request.id)
    }
  }
}
