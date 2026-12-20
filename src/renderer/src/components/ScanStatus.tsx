import { AlertTriangle, Check, LoaderCircle, Pause, Play, RotateCw, X } from 'lucide-react'
import { useI18n } from '@renderer/lib/i18n'
import { cn } from '@renderer/lib/utils'
import { useLibraryStore } from '@renderer/store/library-store'

function ScanStatus(): React.JSX.Element | null {
  const { t } = useI18n()
  const directories = useLibraryStore((state) => state.directories)
  const progress = useLibraryStore((state) => state.progress)
  const startScan = useLibraryStore((state) => state.startScan)
  const pauseScan = useLibraryStore((state) => state.pauseScan)
  const resumeScan = useLibraryStore((state) => state.resumeScan)
  const cancelScan = useLibraryStore((state) => state.cancelScan)

  if (directories.length === 0) return null

  const scanning = progress.phase === 'scanning'
  const paused = progress.phase === 'paused'
  const running = scanning || paused
  const failed = progress.phase === 'error'
  const completed = progress.phase === 'completed'
  const cancelled = progress.phase === 'cancelled'

  const run = (action: () => Promise<unknown>): void => {
    void action().catch((error: unknown) => console.error('Library scan action failed', error))
  }

  return (
    <div
      className={cn(
        'mt-5 overflow-hidden rounded-[5px] border bg-surface/50',
        failed ? 'border-accent/50' : 'border-line/80'
      )}
      data-testid="scan-status"
    >
      <div className="flex items-center gap-3 px-4 py-3">
        <span
          className={cn(
            'grid h-7 w-7 shrink-0 place-items-center rounded-full border',
            failed
              ? 'border-accent/40 bg-accent/10 text-accent'
              : completed
                ? 'border-celadon/50 bg-celadon/15 text-celadon'
                : 'border-line bg-canvas/70 text-muted'
          )}
        >
          {scanning ? (
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
          ) : paused ? (
            <Pause className="h-3.5 w-3.5" />
          ) : failed ? (
            <AlertTriangle className="h-3.5 w-3.5" />
          ) : cancelled ? (
            <X className="h-3.5 w-3.5" />
          ) : (
            <Check className="h-3.5 w-3.5" />
          )}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <p className="text-[12px] font-medium text-ink">
              {scanning
                ? t('library.scanScanning')
                : paused
                  ? t('library.scanPaused')
                  : failed
                    ? t('library.scanError')
                    : completed
                      ? t('library.scanCompleted')
                      : cancelled
                        ? t('library.scanCancelled')
                        : t('library.scanIdle')}
            </p>
            {running || completed || cancelled ? (
              <p className="text-[10px] tracking-[0.04em] text-muted">
                {t('library.scanStats', {
                  files: progress.filesScanned,
                  tracks: progress.tracksFound,
                  errors: progress.errors
                })}
              </p>
            ) : null}
          </div>
          {running && progress.currentPath ? (
            <p
              className="mt-1 truncate font-mono text-[10px] text-muted/75"
              title={progress.currentPath}
            >
              {progress.currentPath}
            </p>
          ) : null}
          {failed && progress.message ? (
            <p className="mt-1 break-words text-[11px] leading-5 text-accent">{progress.message}</p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {scanning ? (
            <button
              type="button"
              className="inline-flex h-7 items-center gap-1 rounded-[3px] border border-line px-2.5 text-[11px] text-muted transition-colors hover:bg-hover hover:text-ink"
              onClick={() => run(pauseScan)}
              data-testid="scan-pause"
            >
              <Pause className="h-3 w-3" />
              {t('library.pauseScan')}
            </button>
          ) : null}
          {paused ? (
            <button
              type="button"
              className="inline-flex h-7 items-center gap-1 rounded-[3px] border border-line px-2.5 text-[11px] text-muted transition-colors hover:bg-hover hover:text-ink"
              onClick={() => run(resumeScan)}
              data-testid="scan-resume"
            >
              <Play className="h-3 w-3" />
              {t('library.resumeScan')}
            </button>
          ) : null}
          {running ? (
            <button
              type="button"
              className="inline-flex h-7 items-center gap-1 rounded-[3px] px-2 text-[11px] text-muted transition-colors hover:bg-hover hover:text-accent"
              onClick={() => run(cancelScan)}
              data-testid="scan-cancel"
              aria-label={t('library.cancelScan')}
              title={t('library.cancelScan')}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              className="inline-flex h-7 items-center gap-1 rounded-[3px] border border-line px-2.5 text-[11px] text-muted transition-colors hover:bg-hover hover:text-ink"
              onClick={() => run(startScan)}
              data-testid="scan-restart"
            >
              <RotateCw className="h-3 w-3" />
              {t('library.rescan')}
            </button>
          )}
        </div>
      </div>

      {running ? (
        <div className="h-[2px] w-full overflow-hidden bg-line/50" aria-hidden>
          <div
            className={cn(
              'h-full w-1/3 bg-accent/70',
              scanning ? 'animate-[scan_1.4s_ease-in-out_infinite]' : 'w-1/2 opacity-40'
            )}
          />
        </div>
      ) : null}
    </div>
  )
}

export default ScanStatus
