import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent
} from 'react'
import { Music2, Upload } from 'lucide-react'
import { useI18n } from '@renderer/lib/i18n'
import { importPathsWithNotice } from '@renderer/lib/library-actions'
import { initOpenRequests } from '@renderer/lib/open-requests'
import { useAppStore } from '@renderer/store/app-store'
import { useLibraryStore } from '@renderer/store/library-store'
import { useNoticeStore } from '@renderer/store/notice-store'
import { usePlaybackStore } from '@renderer/store/playback-store'
import { usePlaylistStore } from '@renderer/store/playlist-store'
import TitleBar from './components/TitleBar'
import Sidebar from './components/Sidebar'
import MainPanel from './components/MainPanel'
import LyricsPanel from './components/LyricsPanel'
import PlayerBar from './components/PlayerBar'
import NoticeToast from './components/NoticeToast'
import { Button } from './components/ui/button'

const PlaylistPanel = lazy(() => import('./components/PlaylistPanel'))
const SettingsDialog = lazy(() => import('./components/SettingsDialog'))

function LoadingScreen(): React.JSX.Element {
  const { t } = useI18n()
  return (
    <div
      className="paper-texture relative flex min-h-0 flex-1 flex-col items-center justify-center gap-4 overflow-hidden bg-canvas px-8 text-center"
      data-testid="app-loading"
    >
      <div className="relative grid h-16 w-16 place-items-center rounded-full border border-line/80 bg-surface/60">
        <span className="absolute inset-0 animate-ping rounded-full border border-accent/15" />
        <Music2 className="h-6 w-6 text-accent/80" />
      </div>
      <div>
        <p className="font-serif text-[20px] font-semibold tracking-[0.12em] text-ink">
          {t('app.loading')}
        </p>
        <p className="mt-2 text-[11px] tracking-[0.14em] text-muted">
          {t('app.loadingDescription')}
        </p>
      </div>
    </div>
  )
}

function ErrorScreen(): React.JSX.Element {
  const { t } = useI18n()
  const error = useAppStore((state) => state.error)
  const init = useAppStore((state) => state.init)

  return (
    <div
      className="paper-texture relative flex min-h-0 flex-1 flex-col items-center justify-center gap-5 overflow-hidden bg-canvas px-8 text-center"
      data-testid="app-error"
    >
      <div className="grid h-16 w-16 place-items-center rounded-full border border-accent/30 bg-accent/5">
        <Music2 className="h-6 w-6 text-accent/80" />
      </div>
      <div className="max-w-[460px]">
        <p className="font-serif text-[24px] font-semibold tracking-[0.08em] text-ink">
          {t('error.title')}
        </p>
        <p className="mt-2 text-[12px] leading-6 text-muted">{t('error.description')}</p>
        {error ? (
          <p className="mt-3 break-words rounded-[3px] border border-line/80 bg-surface/50 px-3 py-2 font-mono text-[10px] leading-5 text-muted">
            {error}
          </p>
        ) : null}
      </div>
      <Button
        onClick={() => {
          void init().catch(() => undefined)
        }}
        data-testid="app-retry"
      >
        {t('common.retry')}
      </Button>
    </div>
  )
}

function App(): React.JSX.Element {
  const { t, language } = useI18n()
  const config = useAppStore((state) => state.config)
  const initialized = useAppStore((state) => state.initialized)
  const loading = useAppStore((state) => state.loading)
  const error = useAppStore((state) => state.error)
  const settingsOpen = useAppStore((state) => state.settingsOpen)
  const appInfo = useAppStore((state) => state.appInfo)
  const init = useAppStore((state) => state.init)
  const activePlaylistId = usePlaylistStore((state) => state.activePlaylistId)
  const setNotice = useNoticeStore((state) => state.setNotice)
  const [draggingFiles, setDraggingFiles] = useState(false)
  const dragDepth = useRef(0)

  useEffect(() => {
    void init().catch(() => undefined)
  }, [init])

  useEffect(() => {
    if (!initialized) return
    let cancelled = false
    void Promise.allSettled([
      useLibraryStore.getState().init(),
      usePlaybackStore.getState().init(),
      usePlaylistStore.getState().init()
    ]).then(() => {
      if (!cancelled) initOpenRequests()
    })
    return () => {
      cancelled = true
    }
  }, [initialized])

  useEffect(() => {
    if (!initialized) return
    let cancelled = false
    void window.biu.app
      .getCrashNotice()
      .then((notice) => {
        if (!cancelled && notice) setNotice(t('notice.crashDetected'))
      })
      .catch((error: unknown) => console.error('Failed to read crash notice', error))
    return () => {
      cancelled = true
    }
  }, [initialized, setNotice, t])

  useEffect(() => {
    document.documentElement.dataset.theme = config.theme
    document.documentElement.lang = language
    document.title = appInfo?.displayName ? `${t('app.name')} · ${appInfo.version}` : t('app.name')
  }, [appInfo, config.theme, language, t])

  const hasFileDrag = (event: ReactDragEvent): boolean =>
    Array.from(event.dataTransfer.types).includes('Files')

  const handleDragEnter = (event: ReactDragEvent<HTMLDivElement>): void => {
    if (!hasFileDrag(event)) return
    event.preventDefault()
    dragDepth.current += 1
    setDraggingFiles(true)
  }

  const handleDragOver = (event: ReactDragEvent<HTMLDivElement>): void => {
    if (!hasFileDrag(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }

  const handleDragLeave = (event: ReactDragEvent<HTMLDivElement>): void => {
    if (!hasFileDrag(event)) return
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDraggingFiles(false)
  }

  const handleDrop = (event: ReactDragEvent<HTMLDivElement>): void => {
    if (!hasFileDrag(event)) return
    event.preventDefault()
    dragDepth.current = 0
    setDraggingFiles(false)

    const files = Array.from(event.dataTransfer.files)
    const paths = files.flatMap((file) => {
      try {
        const path = window.biu.files.getPathForFile(file)
        return path ? [path] : []
      } catch {
        return []
      }
    })
    if (paths.length === 0) return

    const target =
      event.target instanceof HTMLElement
        ? event.target.closest<HTMLElement>('[data-file-drop-playlist]')
        : null
    const playlistId = target ? Number(target.dataset.fileDropPlaylist) : NaN

    void (async () => {
      const result = await importPathsWithNotice(paths)
      if (!result || result.trackIds.length === 0) return

      if (Number.isInteger(playlistId) && playlistId > 0) {
        try {
          const added = await usePlaylistStore.getState().addTracks(playlistId, result.trackIds)
          const playlist = usePlaylistStore
            .getState()
            .playlists.find((item) => item.id === playlistId)
          setNotice(
            t('notice.playlistAdded', {
              name: playlist?.name ?? '',
              added: added.added,
              duplicates: added.duplicates
            })
          )
        } catch (error) {
          console.error('Failed to add dropped tracks to playlist', error)
        }
        return
      }

      await usePlaybackStore
        .getState()
        .playTrackIds(result.trackIds)
        .catch((error: unknown) => console.error('Failed to play dropped files', error))
    })()
  }

  return (
    <div
      className="flex h-screen min-h-0 w-full flex-col overflow-hidden bg-canvas text-ink"
      data-testid="app-shell"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <TitleBar />

      {!initialized && loading ? (
        <LoadingScreen />
      ) : !initialized && error ? (
        <ErrorScreen />
      ) : (
        <>
          <div className="flex min-h-0 flex-1 overflow-hidden">
            {config.layout.showSidebar ? <Sidebar /> : null}
            {activePlaylistId === null ? (
              <MainPanel />
            ) : (
              <Suspense fallback={<div className="min-h-0 flex-1" />}>
                <PlaylistPanel key={activePlaylistId} />
              </Suspense>
            )}
            {config.layout.showLyrics ? <LyricsPanel /> : null}
          </div>
          <PlayerBar />
        </>
      )}

      {settingsOpen ? (
        <Suspense fallback={null}>
          <SettingsDialog />
        </Suspense>
      ) : null}
      <NoticeToast />
      {draggingFiles ? (
        <div
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-canvas/80 p-8 backdrop-blur-sm"
          data-testid="file-drop-overlay"
        >
          <div className="flex w-full max-w-[430px] flex-col items-center gap-3 rounded-[6px] border-2 border-dashed border-accent/50 bg-surface/90 px-8 py-12 text-center shadow-[0_30px_80px_-30px_rgba(0,0,0,0.55)]">
            <Upload className="h-7 w-7 text-accent/80" />
            <p className="font-serif text-[18px] font-semibold tracking-[0.08em] text-ink">
              {t('library.dropTitle')}
            </p>
            <p className="text-[11px] leading-5 text-muted">{t('library.dropDescription')}</p>
          </div>
        </div>
      ) : null}
    </div>
  )
}

export default App
