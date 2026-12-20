import { AlertTriangle, Music2, Play } from 'lucide-react'
import type { Track } from '@shared/types'
import { useI18n } from '@renderer/lib/i18n'
import { cn, formatDuration } from '@renderer/lib/utils'
import TrackContextMenu from './TrackContextMenu'

interface TrackListProps {
  tracks: Track[]
  onPlay?: (track: Track, index: number) => void
}

export default function TrackList({ tracks, onPlay }: TrackListProps): React.JSX.Element {
  const { t } = useI18n()

  return (
    <div className="mt-4" data-testid="track-list">
      <div className="grid grid-cols-[24px_minmax(0,2fr)_minmax(0,1.1fr)_60px] items-center gap-3 border-b border-line/80 px-3 pb-2 text-[10px] uppercase tracking-[0.2em] text-muted/80">
        <span />
        <span>{t('library.trackColumnTitle')}</span>
        <span className="hidden sm:block">{t('library.trackColumnAlbum')}</span>
        <span className="text-right">{t('library.trackColumnDuration')}</span>
      </div>

      <div className="divide-y divide-line/50">
        {tracks.map((track, index) => (
          <TrackContextMenu key={track.id} trackId={track.id} disabled={track.missing}>
            <button
              type="button"
              onClick={() => onPlay?.(track, index)}
              disabled={track.missing}
              data-testid={`track-row-${track.id}`}
              aria-label={`${track.title} — ${track.artist || t('library.unknownArtist')}`}
              className={cn(
                'group grid w-full grid-cols-[24px_minmax(0,2fr)_minmax(0,1.1fr)_60px] items-center gap-3 px-3 py-2.5 text-left transition-colors',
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
        ))}
      </div>

      <div className="mt-3 flex items-center gap-2 px-3 text-[10px] text-muted/70">
        <Music2 className="h-3 w-3" />
        <span>{t('library.localOnly')}</span>
      </div>
    </div>
  )
}
