import { useEffect, useState } from 'react'
import { LoaderCircle, Search } from 'lucide-react'
import type { Track } from '@shared/types'
import type { PlaylistAddResult } from '@shared/playlist'
import { useI18n } from '@renderer/lib/i18n'
import { cn, formatDuration } from '@renderer/lib/utils'
import { usePlaylistStore } from '@renderer/store/playlist-store'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'

const PAGE_SIZE = 100

interface AddTracksDialogProps {
  playlistId: number
  playlistName: string
  onOpenChange: (open: boolean) => void
}

export default function AddTracksDialog({
  playlistId,
  playlistName,
  onOpenChange
}: AddTracksDialogProps): React.JSX.Element {
  const { t } = useI18n()
  const addTracks = usePlaylistStore((state) => state.addTracks)
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [tracks, setTracks] = useState<Track[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<PlaylistAddResult | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 220)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  useEffect(() => {
    let cancelled = false

    const load = async (): Promise<void> => {
      setLoading(true)
      setError(null)
      setResult(null)
      try {
        const response = await window.biu.library.queryTracks({
          search,
          sortBy: 'title',
          sortDirection: 'asc',
          limit: PAGE_SIZE,
          offset: 0
        })
        if (cancelled) return
        setTracks(response.items)
        setTotal(response.total)
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : String(loadError))
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [search])

  const loadMore = async (): Promise<void> => {
    if (loading || loadingMore || tracks.length >= total) return
    setLoadingMore(true)
    try {
      const response = await window.biu.library.queryTracks({
        search,
        sortBy: 'title',
        sortDirection: 'asc',
        limit: PAGE_SIZE,
        offset: tracks.length
      })
      setTracks((current) => [...current, ...response.items])
      setTotal(response.total)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError))
    } finally {
      setLoadingMore(false)
    }
  }

  const toggle = (trackId: number): void => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(trackId)) {
        next.delete(trackId)
      } else {
        next.add(trackId)
      }
      return next
    })
    setResult(null)
  }

  const handleAdd = async (): Promise<void> => {
    if (selected.size === 0) return
    setBusy(true)
    setError(null)
    try {
      const added = await addTracks(playlistId, [...selected])
      setResult(added)
      setSelected(new Set())
    } catch (addError) {
      setError(addError instanceof Error ? addError.message : String(addError))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onOpenChange(false)
      }}
    >
      <DialogContent
        closeLabel={t('common.close')}
        className="flex h-[min(680px,calc(100vh-48px))] w-[min(720px,calc(100vw-32px))] flex-col p-6"
        data-testid="playlist-add-tracks-dialog"
      >
        <div className="shrink-0 pr-8">
          <DialogTitle>{t('playlist.addTracksTitle')}</DialogTitle>
          <DialogDescription className="mt-2">
            {t('playlist.addTracksDescription', { name: playlistName })}
          </DialogDescription>
        </div>

        <div className="mt-5 flex shrink-0 items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted/70" />
            <Input
              autoFocus
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder={t('playlist.pickerSearch')}
              aria-label={t('playlist.pickerSearch')}
              className="pl-9"
              data-testid="playlist-picker-search"
            />
          </div>
          <Button
            onClick={() => void handleAdd()}
            disabled={selected.size === 0 || busy}
            data-testid="playlist-picker-add"
          >
            {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}
            {t('playlist.addSelected', { count: selected.size })}
          </Button>
        </div>

        {result ? (
          <p
            role="status"
            className="mt-3 shrink-0 rounded-[3px] border border-celadon/40 bg-celadon/10 px-3 py-2 text-[11px] text-ink"
            data-testid="playlist-picker-result"
          >
            {t('playlist.addedSummary', {
              added: result.added,
              duplicates: result.duplicates,
              missing: result.missing
            })}
          </p>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="mt-3 shrink-0 rounded-[3px] border border-accent/40 bg-accent/5 px-3 py-2 text-[11px] text-accent"
            data-testid="playlist-picker-error"
          >
            {error}
          </p>
        ) : null}

        <div className="mt-3 flex shrink-0 items-center justify-between text-[10px] text-muted/70">
          <span>{t('playlist.selectedCount', { count: selected.size })}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setSelected(
                  new Set(tracks.filter((track) => !track.missing).map((track) => track.id))
                )
              }
              className="hover:text-ink"
              data-testid="playlist-picker-select-all"
            >
              {t('playlist.selectAll')}
            </button>
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              className="hover:text-ink"
              data-testid="playlist-picker-clear-selection"
            >
              {t('playlist.clearSelection')}
            </button>
          </div>
        </div>

        <div className="mt-2 min-h-0 flex-1 overflow-y-auto rounded-[4px] border border-line/70">
          {loading ? (
            <div className="flex h-full items-center justify-center py-16 text-muted/60">
              <LoaderCircle className="h-5 w-5 animate-spin" />
            </div>
          ) : tracks.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center px-6 py-16 text-center">
              <p className="font-serif text-lg text-ink">
                {search ? t('library.noResultsTitle') : t('playlist.pickerEmpty')}
              </p>
              <p className="mt-2 max-w-[360px] text-[12px] leading-6 text-muted">
                {search ? t('library.noResultsDescription') : t('playlist.pickerEmptyDescription')}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-line/50">
              {tracks.map((track) => {
                const checked = selected.has(track.id)
                return (
                  <label
                    key={track.id}
                    className={cn(
                      'flex cursor-pointer items-center gap-3 px-3 py-2.5 transition-colors hover:bg-hover/60',
                      track.missing && 'cursor-not-allowed opacity-50'
                    )}
                    data-testid={`playlist-picker-track-${track.id}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={track.missing}
                      onChange={() => toggle(track.id)}
                      className="h-3.5 w-3.5 accent-accent"
                      aria-label={track.title}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[13px] text-ink">{track.title}</span>
                        <span className="shrink-0 rounded-[2px] border border-line/80 bg-canvas/60 px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.08em] text-muted">
                          {track.format}
                        </span>
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-muted">
                        {track.artist || t('library.unknownArtist')}
                        <span className="mx-1.5 text-muted/40">·</span>
                        {track.album || t('library.unknownAlbum')}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-muted">
                      {formatDuration(track.durationMs)}
                    </span>
                  </label>
                )
              })}
            </div>
          )}
        </div>

        <div className="mt-3 flex shrink-0 items-center justify-between gap-3">
          <span className="text-[10px] text-muted/70">
            {t('library.showing', { shown: tracks.length, total })}
          </span>
          <div className="flex items-center gap-2">
            {tracks.length < total ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                data-testid="playlist-picker-load-more"
              >
                {t('library.loadMore')}
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
              data-testid="playlist-picker-close"
            >
              {t('common.done')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
