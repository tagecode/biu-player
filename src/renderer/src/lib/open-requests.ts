import type { AppOpenRequest } from '@shared/types'
import { importPathsWithNotice } from '@renderer/lib/library-actions'
import { usePlaybackStore } from '@renderer/store/playback-store'

let initialized = false
let processing: Promise<void> = Promise.resolve()
const handled = new Set<number>()

async function acknowledge(id: number): Promise<void> {
  try {
    await window.biu.app.acknowledgeOpenRequest(id)
  } catch (error) {
    console.error('Failed to acknowledge open request', error)
  }
}

async function processRequest(request: AppOpenRequest): Promise<void> {
  try {
    const result = await importPathsWithNotice(request.paths)
    const playback = usePlaybackStore.getState()
    if (result && result.trackIds.length > 0) {
      if (request.action === 'enqueue') {
        await playback.enqueue(result.trackIds, 'end')
      } else {
        await playback.playTrackIds(result.trackIds)
      }
    }
  } catch (error) {
    console.error('Failed to handle open request', error)
  } finally {
    await acknowledge(request.id)
  }
}

export function initOpenRequests(): void {
  if (initialized) return
  initialized = true

  window.biu.app.onOpenRequest((request) => {
    if (handled.has(request.id)) return
    handled.add(request.id)
    processing = processing
      .then(() => processRequest(request))
      .catch((error: unknown) => {
        console.error('Failed to process open request', error)
      })
  })

  void window.biu.app.markRendererReady().catch((error: unknown) => {
    console.error('Failed to mark the renderer ready', error)
  })
}
