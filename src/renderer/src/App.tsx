import { useEffect } from 'react'
import { Music2 } from 'lucide-react'
import { useI18n } from '@renderer/lib/i18n'
import { useAppStore } from '@renderer/store/app-store'
import { useLibraryStore } from '@renderer/store/library-store'
import { usePlaybackStore } from '@renderer/store/playback-store'
import { usePlaylistStore } from '@renderer/store/playlist-store'
import TitleBar from './components/TitleBar'
import Sidebar from './components/Sidebar'
import MainPanel from './components/MainPanel'
import PlaylistPanel from './components/PlaylistPanel'
import LyricsPanel from './components/LyricsPanel'
import PlayerBar from './components/PlayerBar'
import SettingsDialog from './components/SettingsDialog'
import { Button } from './components/ui/button'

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
  const appInfo = useAppStore((state) => state.appInfo)
  const init = useAppStore((state) => state.init)
  const activePlaylistId = usePlaylistStore((state) => state.activePlaylistId)

  useEffect(() => {
    void init().catch(() => undefined)
  }, [init])

  useEffect(() => {
    if (!initialized) return
    void useLibraryStore
      .getState()
      .init()
      .catch(() => undefined)
    void usePlaybackStore
      .getState()
      .init()
      .catch(() => undefined)
    void usePlaylistStore
      .getState()
      .init()
      .catch(() => undefined)
  }, [initialized])

  useEffect(() => {
    document.documentElement.dataset.theme = config.theme
    document.documentElement.lang = language
    document.title = appInfo?.displayName ? `${t('app.name')} · ${appInfo.version}` : t('app.name')
  }, [appInfo, config.theme, language, t])

  return (
    <div
      className="flex h-screen min-h-0 w-full flex-col overflow-hidden bg-canvas text-ink"
      data-testid="app-shell"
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
            {activePlaylistId === null ? <MainPanel /> : <PlaylistPanel key={activePlaylistId} />}
            {config.layout.showLyrics ? <LyricsPanel /> : null}
          </div>
          <PlayerBar />
        </>
      )}

      <SettingsDialog />
    </div>
  )
}

export default App
