import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, AudioLines, X } from 'lucide-react'
import { findActiveLyricIndex, type LyricsResult } from '@shared/lyrics'
import { useI18n } from '@renderer/lib/i18n'
import { cn } from '@renderer/lib/utils'
import { useAppStore } from '@renderer/store/app-store'
import { usePlaybackStore } from '@renderer/store/playback-store'
import { Switch } from './ui/switch'

interface TrackLyricsState {
  trackId: number
  result: LyricsResult | null
  failed: boolean
}

interface StateBlockProps {
  icon: ReactNode
  title: string
  description?: string
  testId: string
}

function StateBlock({ icon, title, description, testId }: StateBlockProps): React.JSX.Element {
  return (
    <div
      className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-10 text-center"
      data-testid={testId}
    >
      <div className="grid h-14 w-14 place-items-center rounded-full border border-line/90 bg-surface/55">
        {icon}
      </div>
      <p className="mt-5 font-serif text-[17px] font-semibold tracking-[0.06em] text-ink">
        {title}
      </p>
      {description ? (
        <p className="mt-2 max-w-[230px] text-[11px] leading-6 text-muted">{description}</p>
      ) : null}
    </div>
  )
}

export default function LyricsPanel(): React.JSX.Element {
  const { t } = useI18n()
  const config = useAppStore((state) => state.config)
  const updateConfig = useAppStore((state) => state.updateConfig)
  const toggleLyrics = useAppStore((state) => state.toggleLyrics)

  const trackId = usePlaybackStore((state) => state.track?.id ?? null)
  const positionMs = usePlaybackStore((state) => state.positionMs)
  const status = usePlaybackStore((state) => state.status)
  const seek = usePlaybackStore((state) => state.seek)

  const [trackState, setTrackState] = useState<TrackLyricsState | null>(null)
  const [displayPositionMs, setDisplayPositionMs] = useState(positionMs)
  const activeLineRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (trackId === null) return
    let cancelled = false
    const load = async (): Promise<void> => {
      try {
        const result = await window.biu.lyrics.getForTrack(trackId)
        if (!cancelled) {
          setTrackState({ trackId, result, failed: false })
        }
      } catch (error) {
        if (!cancelled) {
          console.error(error)
          setTrackState({ trackId, result: null, failed: true })
        }
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [trackId])

  const state = trackId !== null && trackState?.trackId === trackId ? trackState : null
  const loading = trackId !== null && state === null
  const hasError = Boolean(state?.failed || state?.result?.error)
  const result = state?.result ?? null
  const lines = result?.lines ?? []
  const activeIndex = config.lyrics.syncEnabled
    ? findActiveLyricIndex(lines, displayPositionMs)
    : -1
  const showLyrics =
    trackId !== null && !loading && !hasError && lines.length > 0 && Boolean(result)

  useEffect(() => {
    if (!showLyrics) return
    const timer = window.setTimeout(() => setDisplayPositionMs(positionMs), 0)
    return () => window.clearTimeout(timer)
  }, [positionMs, trackId, showLyrics])

  useEffect(() => {
    if (status !== 'playing' || !config.lyrics.syncEnabled || !showLyrics) return
    const timer = window.setInterval(() => {
      setDisplayPositionMs((value) => value + 50)
    }, 50)
    return () => window.clearInterval(timer)
  }, [status, config.lyrics.syncEnabled, showLyrics])

  useEffect(() => {
    if (!config.lyrics.syncEnabled || activeIndex < 0) return
    activeLineRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [activeIndex, config.lyrics.syncEnabled, trackId])

  return (
    <aside
      className="relative flex min-h-0 shrink-0 flex-col border-l border-line/80 bg-surface/30 backdrop-blur-sm"
      style={{ width: config.layout.lyricsWidth }}
      data-testid="lyrics-panel"
    >
      <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line/70 px-4">
        <div className="min-w-0">
          <p className="text-[8px] uppercase tracking-[0.32em] text-muted/75">
            {t('lyrics.subtitle')}
          </p>
          <h2 className="mt-0.5 font-serif text-[15px] font-semibold tracking-[0.18em] text-ink">
            {t('lyrics.title')}
          </h2>
        </div>
        <button
          type="button"
          aria-label={t('titlebar.toggleLyrics')}
          title={t('titlebar.toggleLyrics')}
          onClick={() => void toggleLyrics()}
          className="grid h-7 w-7 place-items-center rounded-[3px] text-muted transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 px-4 pt-3">
        <span className="text-[10px] tracking-[0.06em] text-muted">{t('lyrics.sync')}</span>
        <Switch
          checked={config.lyrics.syncEnabled}
          onCheckedChange={(checked) => {
            void updateConfig({ lyrics: { syncEnabled: checked } }).catch((error: unknown) =>
              console.error(error)
            )
          }}
          aria-label={t('lyrics.sync')}
          data-testid="lyrics-sync"
        />
      </div>

      {trackId === null ? (
        <StateBlock
          icon={<AudioLines className="h-5 w-5 text-muted/80" />}
          title={t('lyrics.emptyTitle')}
          description={t('lyrics.emptyDescription')}
          testId="lyrics-empty"
        />
      ) : loading ? (
        <StateBlock
          icon={<AudioLines className="h-5 w-5 animate-pulse text-muted/80" />}
          title={t('lyrics.loading')}
          testId="lyrics-loading"
        />
      ) : hasError ? (
        <StateBlock
          icon={<AlertTriangle className="h-5 w-5 text-accent/80" />}
          title={t('lyrics.readError')}
          description={t('lyrics.readErrorDescription')}
          testId="lyrics-error"
        />
      ) : !showLyrics ? (
        <StateBlock
          icon={<AudioLines className="h-5 w-5 text-muted/80" />}
          title={t('lyrics.noLyricsTitle')}
          description={t('lyrics.noLyricsDescription')}
          testId="lyrics-no-lyrics"
        />
      ) : (
        <div
          className="relative min-h-0 flex-1 overflow-y-auto px-5 py-8"
          data-testid="lyrics-lines"
        >
          <div className="mx-auto flex max-w-[300px] flex-col items-center gap-1">
            {result?.metadata.title || result?.metadata.artist ? (
              <div className="mb-7 text-center">
                {result.metadata.title ? (
                  <p className="font-serif text-[16px] font-semibold tracking-[0.08em] text-ink">
                    {result.metadata.title}
                  </p>
                ) : null}
                {result.metadata.artist ? (
                  <p className="mt-1 text-[10px] tracking-[0.16em] text-muted">
                    {result.metadata.artist}
                  </p>
                ) : null}
              </div>
            ) : null}

            {lines.map((line, index) => {
              const active = index === activeIndex
              return (
                <button
                  key={`${line.timeMs}-${index}`}
                  type="button"
                  ref={active ? activeLineRef : undefined}
                  data-testid={`lyrics-line-${index}`}
                  aria-current={active ? 'true' : undefined}
                  title={t('lyrics.clickToSeek')}
                  onClick={() => {
                    void seek(line.timeMs).catch((error: unknown) => console.error(error))
                  }}
                  className={cn(
                    'block w-full break-words rounded-[3px] border border-transparent px-3 py-1.5 text-center font-serif text-[15px] leading-7 transition-all duration-300 focus-visible:ring-2 focus-visible:ring-ring',
                    active
                      ? 'scale-[1.02] border-line/70 bg-surface/65 text-ink shadow-sm'
                      : 'text-muted/65 hover:bg-hover/60 hover:text-ink/85'
                  )}
                >
                  {line.text}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </aside>
  )
}
