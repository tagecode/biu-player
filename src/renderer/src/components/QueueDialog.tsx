import { useEffect, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, LoaderCircle, Music2, Trash2, X } from 'lucide-react'
import { useI18n } from '@renderer/lib/i18n'
import { cn, formatDuration } from '@renderer/lib/utils'
import { usePlaybackStore } from '@renderer/store/playback-store'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog'

interface QueueDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function IconButton({
  label,
  disabled,
  onClick,
  testId,
  children
}: {
  label: string
  disabled?: boolean
  onClick: () => void
  testId: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <Button
      variant="ghost"
      size="icon"
      disabled={disabled}
      onClick={onClick}
      aria-label={label}
      title={label}
      data-testid={testId}
      className="h-7 w-7 shrink-0"
    >
      {children}
    </Button>
  )
}

export default function QueueDialog({ open, onOpenChange }: QueueDialogProps): React.JSX.Element {
  const { t } = useI18n()
  const queue = usePlaybackStore((state) => state.queue)
  const status = usePlaybackStore((state) => state.status)
  const refreshQueue = usePlaybackStore((state) => state.refreshQueue)
  const playQueueItem = usePlaybackStore((state) => state.playQueueItem)
  const removeQueueItem = usePlaybackStore((state) => state.removeQueueItem)
  const moveQueueItem = usePlaybackStore((state) => state.moveQueueItem)
  const clearQueue = usePlaybackStore((state) => state.clearQueue)
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    void refreshQueue().catch((error: unknown) => {
      if (!cancelled) setActionError(messageOf(error))
    })
    return () => {
      cancelled = true
    }
  }, [open, refreshQueue])

  const run = (action: () => Promise<void>): void => {
    setActionError(null)
    void action().catch((error: unknown) => setActionError(messageOf(error)))
  }

  const current = queue.current
  const upNext = queue.upNext

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="w-[min(640px,calc(100vw-32px))] max-h-[82vh] overflow-hidden"
        closeLabel={t('common.close')}
        data-testid="queue-dialog"
      >
        <div className="flex min-h-0 flex-col px-6 pb-6 pt-6">
          <DialogTitle data-testid="queue-dialog-title">{t('queue.title')}</DialogTitle>
          <DialogDescription className="mt-1.5 pr-8">{t('queue.description')}</DialogDescription>

          {actionError ? (
            <div
              role="alert"
              className="mt-4 rounded-[3px] border border-accent/40 bg-accent/5 px-3 py-2 text-[11px] leading-5 text-accent"
              data-testid="queue-error"
            >
              {actionError}
            </div>
          ) : null}

          <section className="mt-5 shrink-0 rounded-[4px] border border-line/80 bg-canvas/50 p-3.5">
            <p className="text-[10px] uppercase tracking-[0.22em] text-muted/70">
              {t('queue.current')}
            </p>
            {current ? (
              <div className="mt-2.5 flex items-center gap-3" data-testid="queue-current">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[4px] border border-line/80 bg-surface-2">
                  <Music2 className="h-4 w-4 text-accent/75" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-ink">
                    {current.title}
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] text-muted">
                    {current.artist || t('library.unknownArtist')}
                    <span className="mx-1.5 text-muted/40">·</span>
                    {current.album || t('library.unknownAlbum')}
                  </span>
                </span>
                <span className="shrink-0 text-right font-mono text-[11px] text-muted">
                  {formatDuration(current.durationMs)}
                </span>
                {status === 'playing' ? (
                  <span className="flex items-center gap-1 text-[10px] text-celadon">
                    <span className="h-1.5 w-1.5 rounded-full bg-celadon" />
                    <span className="sr-only">{t('player.playingLabel')}</span>
                  </span>
                ) : null}
              </div>
            ) : (
              <p className="mt-2 text-[12px] text-muted">{t('player.idleTitle')}</p>
            )}
          </section>

          <div className="mt-5 flex shrink-0 items-center justify-between">
            <div className="flex items-baseline gap-2">
              <h2 className="font-serif text-[18px] font-medium tracking-[0.04em] text-ink">
                {t('queue.upNext')}
              </h2>
              <span className="text-[10px] text-muted/70">
                {t('queue.count', { count: upNext.length })}
              </span>
            </div>
            <Button
              variant="ghost"
              size="sm"
              disabled={upNext.length === 0}
              onClick={() => run(clearQueue)}
              data-testid="queue-clear"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t('queue.clear')}
            </Button>
          </div>

          <div className="mt-2 min-h-[180px] flex-1 overflow-y-auto rounded-[4px] border border-line/70">
            {upNext.length === 0 ? (
              <div
                className="flex h-full min-h-[180px] flex-col items-center justify-center px-6 py-10 text-center"
                data-testid="queue-empty"
              >
                <Music2 className="h-6 w-6 text-muted/50" />
                <p className="mt-3 font-serif text-[17px] text-ink">{t('queue.emptyTitle')}</p>
                <p className="mt-2 max-w-[330px] text-[12px] leading-6 text-muted">
                  {t('queue.emptyDescription')}
                </p>
              </div>
            ) : (
              <div role="list" aria-label={t('queue.upNext')}>
                {upNext.map((track, index) => (
                  <div
                    key={`${track.id}-${index}`}
                    role="listitem"
                    className="flex items-center gap-2 border-b border-line/50 px-2.5 py-2 last:border-b-0"
                    data-testid={`queue-item-${index}`}
                  >
                    <span className="w-5 shrink-0 text-right font-mono text-[10px] text-muted/60">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <button
                      type="button"
                      disabled={track.missing}
                      onClick={() => run(() => playQueueItem(index))}
                      aria-label={`${t('player.play')} ${track.title}`}
                      data-testid={`queue-play-${index}`}
                      className={cn(
                        'min-w-0 flex-1 rounded-[2px] px-1 py-0.5 text-left transition-colors',
                        track.missing
                          ? 'cursor-default opacity-50'
                          : 'hover:bg-hover/70 focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent/60'
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[13px] text-ink">{track.title}</span>
                        <span className="shrink-0 rounded-[2px] border border-line/80 bg-surface/60 px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.08em] text-muted">
                          {track.format}
                        </span>
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-muted">
                        {track.artist || t('library.unknownArtist')}
                        <span className="mx-1.5 text-muted/40">·</span>
                        {track.album || t('library.unknownAlbum')}
                      </span>
                    </button>
                    <span className="hidden w-11 shrink-0 text-right font-mono text-[10px] text-muted sm:block">
                      {formatDuration(track.durationMs)}
                    </span>
                    <IconButton
                      label={t('queue.moveUp')}
                      disabled={index === 0}
                      onClick={() => run(() => moveQueueItem(index, index - 1))}
                      testId={`queue-move-up-${index}`}
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </IconButton>
                    <IconButton
                      label={t('queue.moveDown')}
                      disabled={index === upNext.length - 1}
                      onClick={() => run(() => moveQueueItem(index, index + 1))}
                      testId={`queue-move-down-${index}`}
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </IconButton>
                    <IconButton
                      label={t('queue.remove')}
                      onClick={() => run(() => removeQueueItem(index))}
                      testId={`queue-remove-${index}`}
                    >
                      <X className="h-3.5 w-3.5" />
                    </IconButton>
                  </div>
                ))}
              </div>
            )}
          </div>

          <p className="mt-3 flex shrink-0 items-center gap-2 text-[10px] text-muted/60">
            {status === 'loading' ? <LoaderCircle className="h-3 w-3 animate-spin" /> : null}
            {t('queue.footerHint')}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  )
}
