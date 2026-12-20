import { lazy, Suspense, useState } from 'react'
import {
  ListMusic,
  LoaderCircle,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Square,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import type { PlaybackMode } from '@shared/types'
import { useI18n } from '@renderer/lib/i18n'
import { cn, formatDuration } from '@renderer/lib/utils'
import { usePlaybackStore } from '@renderer/store/playback-store'
import { Button } from './ui/button'
import { Slider } from './ui/slider'

const QueueDialog = lazy(() => import('./QueueDialog'))

const MODE_ORDER: PlaybackMode[] = ['sequence', 'repeat-all', 'repeat-one', 'shuffle']

const MODE_LABEL: Record<
  PlaybackMode,
  'player.modeSequence' | 'player.modeRepeatAll' | 'player.modeRepeatOne' | 'player.modeShuffle'
> = {
  sequence: 'player.modeSequence',
  'repeat-all': 'player.modeRepeatAll',
  'repeat-one': 'player.modeRepeatOne',
  shuffle: 'player.modeShuffle'
}

export default function PlayerBar(): React.JSX.Element {
  const { t } = useI18n()
  const status = usePlaybackStore((state) => state.status)
  const track = usePlaybackStore((state) => state.track)
  const positionMs = usePlaybackStore((state) => state.positionMs)
  const durationMs = usePlaybackStore((state) => state.durationMs)
  const volume = usePlaybackStore((state) => state.volume)
  const muted = usePlaybackStore((state) => state.muted)
  const mode = usePlaybackStore((state) => state.mode)
  const queueLength = usePlaybackStore((state) => state.queueLength)
  const upNextLength = usePlaybackStore((state) => state.upNextLength)
  const error = usePlaybackStore((state) => state.error)
  const play = usePlaybackStore((state) => state.play)
  const pause = usePlaybackStore((state) => state.pause)
  const stopPlayback = usePlaybackStore((state) => state.stop)
  const next = usePlaybackStore((state) => state.next)
  const previous = usePlaybackStore((state) => state.previous)
  const seek = usePlaybackStore((state) => state.seek)
  const setVolume = usePlaybackStore((state) => state.setVolume)
  const setMuted = usePlaybackStore((state) => state.setMuted)
  const setMode = usePlaybackStore((state) => state.setMode)
  const deviceEvent = usePlaybackStore((state) => state.deviceEvent)
  const dismissDeviceNotice = usePlaybackStore((state) => state.dismissDeviceNotice)

  const [scrub, setScrub] = useState<{ trackId: number | null; value: number } | null>(null)
  const [queueOpen, setQueueOpen] = useState(false)
  const activeScrub = scrub && scrub.trackId === (track?.id ?? null) ? scrub.value : null
  const displayPosition = activeScrub ?? positionMs
  const playing = status === 'playing'
  const loading = status === 'loading'
  const hasTrack = track !== null
  const modeLabel = t(MODE_LABEL[mode])
  const nextMode = MODE_ORDER[(MODE_ORDER.indexOf(mode) + 1) % MODE_ORDER.length] ?? 'sequence'
  const deviceNotice =
    deviceEvent?.reason === 'device-lost'
      ? t('player.deviceLost', {
          deviceName: deviceEvent.deviceName ?? t('player.defaultOutput')
        })
      : deviceEvent?.reason === 'fallback'
        ? t('player.deviceFallback', {
            deviceName: deviceEvent.deviceName ?? t('player.defaultOutput')
          })
        : null

  const cycleMode = (): void => {
    void setMode(nextMode).catch((updateError: unknown) =>
      console.error('Failed to update playback mode', updateError)
    )
  }

  const togglePlay = (): void => {
    if (playing) {
      void pause().catch((updateError: unknown) =>
        console.error('Failed to pause playback', updateError)
      )
      return
    }
    void play().catch((updateError: unknown) =>
      console.error('Failed to start playback', updateError)
    )
  }

  const toggleMute = (): void => {
    void setMuted(!muted).catch((updateError: unknown) =>
      console.error('Failed to update muted state', updateError)
    )
  }

  const commitVolume = (value: number): void => {
    void setVolume(value).catch((updateError: unknown) =>
      console.error('Failed to update volume', updateError)
    )
  }

  const commitSeek = (value: number): void => {
    setScrub(null)
    void seek(value).catch((seekError: unknown) => console.error('Failed to seek', seekError))
  }

  const secondaryText =
    status === 'error' && error
      ? error.message
      : track
        ? track.artist || t('library.unknownArtist')
        : t('player.idleArtist')

  return (
    <>
      <footer
        className="relative z-10 flex h-[96px] shrink-0 items-center gap-5 border-t border-line/80 bg-surface/70 px-5 backdrop-blur-md"
        data-testid="player-bar"
      >
        {deviceNotice ? (
          <div
            className="absolute inset-x-0 bottom-full z-20 flex justify-center px-4 pb-2"
            role="status"
            aria-live="polite"
          >
            <div className="flex max-w-xl items-center gap-2.5 rounded-[4px] border border-accent/30 bg-surface/95 px-3 py-2 text-[11px] text-ink shadow-xl backdrop-blur">
              <VolumeX className="h-3.5 w-3.5 shrink-0 text-accent" />
              <span className="min-w-0 flex-1">{deviceNotice}</span>
              <button
                type="button"
                onClick={dismissDeviceNotice}
                aria-label={t('common.close')}
                className="grid h-5 w-5 shrink-0 place-items-center rounded-[2px] text-muted transition-colors hover:bg-hover hover:text-ink"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          </div>
        ) : null}
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          <div className="relative grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-[4px] border border-line/80 bg-surface-2 shadow-[0_8px_20px_-14px_rgba(0,0,0,0.6)]">
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_32%_25%,rgba(255,255,255,0.2),transparent_38%)]" />
            <Music2 className="relative h-5 w-5 text-accent/75" />
          </div>
          <div className="min-w-0">
            <p
              className="truncate text-[13px] font-medium text-ink"
              title={track?.title}
              data-testid="player-track-title"
            >
              {track?.title ?? t('player.idleTitle')}
            </p>
            <p
              className={cn(
                'mt-0.5 truncate text-[11px]',
                status === 'error' ? 'text-accent' : 'text-muted'
              )}
              title={secondaryText}
              data-testid="player-track-artist"
            >
              {secondaryText}
            </p>
            <div className="mt-1 flex items-center gap-2">
              <span className="rounded-[2px] border border-line px-1.5 py-px text-[8px] uppercase tracking-[0.16em] text-muted/80">
                {track ? track.format : t('player.local')}
              </span>
              <span className="hidden text-[9px] text-muted/70 sm:inline">
                {t('player.output')}
              </span>
            </div>
          </div>
        </div>

        <div className="flex w-[min(430px,44vw)] shrink-0 flex-col items-center gap-1.5">
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              disabled={queueLength <= 1}
              onClick={() => void previous().catch((error: unknown) => console.error(error))}
              aria-label={t('player.previous')}
              data-testid="player-previous"
            >
              <SkipBack className="h-4 w-4" />
            </Button>
            <Button
              aria-label={playing ? t('player.pause') : t('player.play')}
              disabled={!hasTrack || loading}
              onClick={togglePlay}
              className="h-10 w-10 rounded-full p-0"
              data-testid="player-play"
            >
              {loading ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : playing ? (
                <Pause className="h-4 w-4" />
              ) : (
                <Play className="ml-0.5 h-4 w-4" />
              )}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              disabled={upNextLength === 0 && queueLength <= 1}
              onClick={() => void next().catch((error: unknown) => console.error(error))}
              aria-label={t('player.next')}
              data-testid="player-next"
            >
              <SkipForward className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              disabled={!hasTrack || loading || status === 'stopped'}
              onClick={() =>
                void stopPlayback().catch((stopError: unknown) =>
                  console.error('Failed to stop playback', stopError)
                )
              }
              aria-label={t('player.stop')}
              data-testid="player-stop"
            >
              <Square className="h-3.5 w-3.5" />
            </Button>
          </div>

          <div className="flex w-full items-center gap-2.5">
            <span className="w-9 shrink-0 text-right font-mono text-[9px] text-muted/80">
              {formatDuration(displayPosition)}
            </span>
            <Slider
              key={`progress-${track?.id ?? 'none'}`}
              value={[displayPosition]}
              max={Math.max(durationMs, 1)}
              step={1}
              disabled={!hasTrack || durationMs <= 0 || loading}
              aria-label={t('player.progress')}
              data-testid="player-progress"
              className="flex-1"
              onValueChange={(values) => {
                const value = values[0]
                if (value !== undefined) {
                  setScrub({ trackId: track?.id ?? null, value })
                }
              }}
              onValueCommit={(values) => {
                const value = values[0]
                if (value !== undefined) {
                  commitSeek(value)
                }
              }}
            />
            <span className="w-9 shrink-0 font-mono text-[9px] text-muted/80">
              {formatDuration(durationMs)}
            </span>
          </div>
        </div>

        <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setQueueOpen(true)}
            aria-label={t('player.queue')}
            title={t('player.queue')}
            data-testid="player-queue"
            className="relative"
          >
            <ListMusic className="h-4 w-4" />
            {upNextLength > 0 ? (
              <span
                className="absolute right-1 top-1 min-w-[14px] rounded-full bg-accent px-1 text-center font-mono text-[8px] leading-[14px] text-accent-foreground"
                data-testid="player-queue-count"
              >
                {upNextLength > 99 ? '99+' : upNextLength}
              </span>
            ) : null}
          </Button>

          <Button
            variant="ghost"
            size="icon"
            onClick={cycleMode}
            aria-label={modeLabel}
            title={modeLabel}
            data-testid="player-mode"
            className={cn('transition-colors', mode !== 'sequence' ? 'text-accent' : 'text-muted')}
          >
            {mode === 'repeat-one' ? (
              <Repeat1 className="h-4 w-4" />
            ) : mode === 'shuffle' ? (
              <Shuffle className="h-4 w-4" />
            ) : (
              <Repeat className="h-4 w-4" />
            )}
          </Button>

          <Button
            variant="ghost"
            size="icon"
            onClick={toggleMute}
            aria-label={muted ? t('player.unmute') : t('player.mute')}
            data-testid="player-mute"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </Button>
          <Slider
            key={`volume-${volume}`}
            defaultValue={[volume]}
            min={0}
            max={1}
            step={0.01}
            aria-label={t('player.volume')}
            data-testid="player-volume"
            className="w-24"
            onValueCommit={(next) => {
              const committed = next[0]
              if (committed !== undefined) commitVolume(committed)
            }}
          />
        </div>
      </footer>
      {queueOpen ? (
        <Suspense fallback={null}>
          <QueueDialog open={queueOpen} onOpenChange={setQueueOpen} />
        </Suspense>
      ) : null}
    </>
  )
}
