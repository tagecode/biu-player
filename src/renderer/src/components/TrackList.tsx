import { AlertTriangle, Music2, Play } from 'lucide-react'
import type { RefObject } from 'react'
import type { Track } from '@shared/types'
import { useI18n } from '@renderer/lib/i18n'
import { cn, formatDuration } from '@renderer/lib/utils'
import { usePlaybackStore } from '@renderer/store/playback-store'
import TrackContextMenu from './TrackContextMenu'
import VirtualList from './VirtualList'

const ROW_HEIGHT = 60

interface TrackListProps {
  total: number
  getTrack: (index: number) => Track | undefined
  scrollRef: RefObject<HTMLElement | null>
  onPlay?: (track: Track, index: number) => void
  onRangeChange?: (start: number, end: number) => void
}

function TrackRowSkeleton(): React.JSX.Element {
  return (
    <div
      aria-hidden
      className="flex h-full items-center gap-3 border-b border-line/40 px-3"
      data-testid="track-row-skeleton"
    >
      <span className="h-5 w-5 animate-pulse rounded-full bg-hover/60" />
      <span className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="block h-3 w-1/2 animate-pulse rounded-[2px] bg-hover/60" />
        <span className="block h-2.5 w-1/3 animate-pulse rounded-[2px] bg-hover/50" />
      </span>
      <span className="h-3 w-9 animate-pulse rounded-[2px] bg-hover/50" />
    </div>
  )
}

export default function TrackList({
  total,
  getTrack,
  scrollRef,
  onPlay,
  onRangeChange
}: TrackListProps): React.JSX.Element {
  const { t } = useI18n()
  const currentTrackId = usePlaybackStore((state) => state.track?.id ?? null)

  return (
    <div className="mt-4" data-testid="track-list">
      <div className="grid grid-cols-[24px_minmax(0,2fr)_minmax(0,1.1fr)_60px] items-center gap-3 border-b border-line/80 px-3 pb-2 text-[10px] uppercase tracking-[0.2em] text-muted/80">
        <span />
        <span>{t('library.trackColumnTitle')}</span>
        <span className="hidden sm:block">{t('library.trackColumnAlbum')}</span>
        <span className="text-right">{t('library.trackColumnDuration')}</span>
      </div>

      <div className="mb-2 mt-2 flex items-center gap-2 px-3 text-[10px] text-muted/70">
        <Music2 className="h-3 w-3" />
        <span>{t('library.localOnly')}</span>
      </div>

      <VirtualList
        itemCount={total}
        rowHeight={ROW_HEIGHT}
        scrollRef={scrollRef}
        onRangeChange={onRangeChange}
        renderRow={(index) => {
          const track = getTrack(index)
          if (!track) return <TrackRowSkeleton />
          const isCurrent = track.id === currentTrackId
          return (
            <TrackContextMenu trackId={track.id} disabled={track.missing}>
              <button
                type="button"
                onClick={() => onPlay?.(track, index)}
                disabled={track.missing}
                data-testid={`track-row-${track.id}`}
                data-current={isCurrent ? 'true' : undefined}
                aria-current={isCurrent ? 'true' : undefined}
                aria-label={`${track.title} — ${track.artist || t('library.unknownArtist')}`}
                className={cn(
                  'group grid h-full w-full grid-cols-[24px_minmax(0,2fr)_minmax(0,1.1fr)_60px] items-center gap-3 border-b border-line/50 px-3 py-2.5 text-left transition-colors',
                  isCurrent && 'bg-active/60',
                  track.missing
                    ? 'cursor-default opacity-50'
                    : onPlay
                      ? 'hover:bg-hover/80'
                      : 'cursor-default'
                )}
              >
                <span className="grid h-6 w-6 place-items-center rounded-full text-muted/70">
                  {track.missing ? (
                    <AlertTriangle className="h-3.5 w-3.5 text-accent/80" />
                  ) : isCurrent ? (
                    <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
                  ) : (
                    <span className="text-[10px] font-mono group-hover:hidden">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                  )}
                  {!track.missing && onPlay ? (
                    <Play className="hidden h-3 w-3 fill-current group-hover:block" />
                  ) : null}
                </span>

                <span className="min-w-0">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-[13px] text-ink" title={track.title}>
                      {track.title}
                    </span>
                    <span className="shrink-0 rounded-[2px] border border-line/80 bg-canvas/60 px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.08em] text-muted">
                      {track.format}
                    </span>
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] text-muted">
                    {track.artist || t('library.unknownArtist')}
                    {track.year ? ` · ${track.year}` : ''}
                  </span>
                </span>

                <span
                  className="hidden min-w-0 truncate text-[12px] text-muted sm:block"
                  title={track.album}
                >
                  {track.album || t('library.unknownAlbum')}
                </span>

                <span className="text-right font-mono text-[11px] text-muted">
                  {formatDuration(track.durationMs)}
                </span>
              </button>
            </TrackContextMenu>
          )
        }}
        className="mt-1"
        role="list"
        ariaLabel={t('library.trackListLabel')}
        testId="track-list-rows"
        itemRole="listitem"
      />
    </div>
  )
}
