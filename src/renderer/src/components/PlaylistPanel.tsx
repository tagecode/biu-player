import { useEffect, useRef, useState, type DragEvent as ReactDragEvent } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Copy,
  GripVertical,
  LoaderCircle,
  Music2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Undo2
} from 'lucide-react'
import type { PlaylistItem, PlaylistSortField } from '@shared/playlist'
import type { TranslationKey } from '@renderer/lib/i18n'
import { useI18n } from '@renderer/lib/i18n'
import { cn, formatDuration } from '@renderer/lib/utils'
import { useActivePlaylist, usePlaylistStore } from '@renderer/store/playlist-store'
import { usePlaybackStore } from '@renderer/store/playback-store'
import AddTracksDialog from './AddTracksDialog'
import ConfirmDialog from './ConfirmDialog'
import PlaylistNameDialog, { type PlaylistNameDialogMode } from './PlaylistNameDialog'
import TrackContextMenu from './TrackContextMenu'
import VirtualList from './VirtualList'
import { Button } from './ui/button'
import { Input } from './ui/input'

const PLAYLIST_ROW_HEIGHT = 64

const SORT_OPTIONS: Array<{ value: PlaylistSortField; labelKey: TranslationKey }> = [
  { value: 'manual', labelKey: 'playlist.sortManual' },
  { value: 'title', labelKey: 'library.sortTitle' },
  { value: 'artist', labelKey: 'library.sortArtist' },
  { value: 'album', labelKey: 'library.sortAlbum' },
  { value: 'albumArtist', labelKey: 'playlist.sortAlbumArtist' },
  { value: 'year', labelKey: 'library.sortYear' },
  { value: 'durationMs', labelKey: 'library.sortDuration' },
  { value: 'addedAt', labelKey: 'library.sortAddedAt' },
  { value: 'path', labelKey: 'playlist.sortPath' }
]

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function makeCopyName(name: string, suffix: string): string {
  const tail = ` ${suffix}`
  return `${name.slice(0, Math.max(1, 120 - tail.length))}${tail}`
}

export default function PlaylistPanel(): React.JSX.Element | null {
  const { t } = useI18n()
  const activePlaylist = useActivePlaylist()
  const items = usePlaylistStore((state) => state.items)
  const total = usePlaylistStore((state) => state.total)
  const loading = usePlaylistStore((state) => state.loading)
  const loadingMore = usePlaylistStore((state) => state.loadingMore)
  const initialized = usePlaylistStore((state) => state.initialized)
  const storeError = usePlaylistStore((state) => state.error)
  const search = usePlaylistStore((state) => state.search)
  const sortBy = usePlaylistStore((state) => state.sortBy)
  const sortDirection = usePlaylistStore((state) => state.sortDirection)
  const selectedIds = usePlaylistStore((state) => state.selectedIds)
  const lastRemoved = usePlaylistStore((state) => state.lastRemoved)
  const init = usePlaylistStore((state) => state.init)
  const loadItems = usePlaylistStore((state) => state.loadItems)
  const setSearch = usePlaylistStore((state) => state.setSearch)
  const setSort = usePlaylistStore((state) => state.setSort)
  const loadMore = usePlaylistStore((state) => state.loadMore)
  const renamePlaylist = usePlaylistStore((state) => state.renamePlaylist)
  const duplicatePlaylist = usePlaylistStore((state) => state.duplicatePlaylist)
  const removePlaylist = usePlaylistStore((state) => state.removePlaylist)
  const removeSelected = usePlaylistStore((state) => state.removeSelected)
  const undoRemove = usePlaylistStore((state) => state.undoRemove)
  const moveItem = usePlaylistStore((state) => state.moveItem)
  const toggleSelected = usePlaylistStore((state) => state.toggleSelected)
  const selectAllLoaded = usePlaylistStore((state) => state.selectAllLoaded)
  const clearSelection = usePlaylistStore((state) => state.clearSelection)
  const playPlaylistTrack = usePlaybackStore((state) => state.playPlaylistTrack)

  const [searchInput, setSearchInput] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [nameMode, setNameMode] = useState<PlaylistNameDialogMode | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [draggingId, setDraggingId] = useState<number | null>(null)
  const [dropTarget, setDropTarget] = useState<{
    itemId: number
    position: 'before' | 'after'
  } | null>(null)
  const listScrollerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = searchInput.trim()
      if (next === search) return
      clearSelection()
      setActionError(null)
      void setSearch(next).catch((error: unknown) => setActionError(messageOf(error)))
    }, 220)
    return () => window.clearTimeout(timer)
  }, [clearSelection, search, searchInput, setSearch])

  useEffect(() => {
    listScrollerRef.current?.scrollTo({ top: 0 })
  }, [activePlaylist?.id, search, sortBy, sortDirection])

  const selectedCount = selectedIds.size
  const allLoadedSelected = items.length > 0 && items.every((item) => selectedIds.has(item.itemId))
  const canDrag =
    sortBy === 'manual' && search === '' && !loading && items.length === total && items.length > 1
  const showUndo = lastRemoved !== null && lastRemoved.playlistId === activePlaylist?.id
  const error = actionError ?? storeError

  if (!activePlaylist) {
    return (
      <section
        className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center bg-canvas"
        data-testid="playlist-panel-empty"
      >
        {initialized ? null : (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void init().catch(() => undefined)}
            data-testid="playlist-retry-init"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t('common.retry')}
          </Button>
        )}
      </section>
    )
  }

  const handleSortChange = (next: PlaylistSortField): void => {
    clearSelection()
    setActionError(null)
    void setSort(next, sortDirection).catch((error: unknown) => setActionError(messageOf(error)))
  }

  const handleSortDirection = (): void => {
    clearSelection()
    setActionError(null)
    void setSort(sortBy, sortDirection === 'asc' ? 'desc' : 'asc').catch((error: unknown) =>
      setActionError(messageOf(error))
    )
  }

  const handlePlayItem = (item: PlaylistItem): void => {
    setActionError(null)
    void playPlaylistTrack(activePlaylist.id, item.track.id, {
      search,
      sortBy,
      sortDirection
    }).catch((error: unknown) => setActionError(messageOf(error)))
  }

  const handleRemoveSelected = async (): Promise<void> => {
    if (selectedCount === 0) return
    setActionError(null)
    try {
      await removeSelected()
    } catch (error: unknown) {
      setActionError(messageOf(error))
      throw error
    }
  }

  const handleUndo = async (): Promise<void> => {
    setActionError(null)
    try {
      await undoRemove()
    } catch (error: unknown) {
      setActionError(messageOf(error))
    }
  }

  const handleLoadMore = async (): Promise<void> => {
    setActionError(null)
    try {
      await loadMore()
    } catch (error: unknown) {
      setActionError(messageOf(error))
    }
  }

  const handleDragStart = (event: ReactDragEvent<HTMLDivElement>, itemId: number): void => {
    if (!canDrag) {
      event.preventDefault()
      return
    }
    setDraggingId(itemId)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(itemId))
  }

  const handleDragOver = (event: ReactDragEvent<HTMLDivElement>, itemId: number): void => {
    if (!canDrag || draggingId === null || draggingId === itemId) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const rect = event.currentTarget.getBoundingClientRect()
    const position = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
    if (dropTarget?.itemId !== itemId || dropTarget.position !== position) {
      setDropTarget({ itemId, position })
    }
  }

  const handleDrop = (event: ReactDragEvent<HTMLDivElement>, targetItemId: number): void => {
    event.preventDefault()
    event.stopPropagation()
    const sourceId = draggingId
    const position = dropTarget?.itemId === targetItemId ? dropTarget.position : 'before'
    setDraggingId(null)
    setDropTarget(null)
    if (!canDrag || sourceId === null || sourceId === targetItemId) return
    const fromIndex = items.findIndex((item) => item.itemId === sourceId)
    const targetIndex = items.findIndex((item) => item.itemId === targetItemId)
    if (fromIndex < 0 || targetIndex < 0 || fromIndex === targetIndex) return
    const targetAfterRemoval = targetIndex - (fromIndex < targetIndex ? 1 : 0)
    const finalIndex = targetAfterRemoval + (position === 'after' ? 1 : 0)
    setActionError(null)
    void moveItem(sourceId, finalIndex).catch((error: unknown) => setActionError(messageOf(error)))
  }

  const handleDragEnd = (): void => {
    setDraggingId(null)
    setDropTarget(null)
  }

  const handleRename = async (name: string): Promise<void> => {
    setActionError(null)
    try {
      await renamePlaylist(activePlaylist.id, name)
    } catch (error: unknown) {
      setActionError(messageOf(error))
      throw error
    }
  }

  const handleDuplicate = async (name: string): Promise<void> => {
    setActionError(null)
    try {
      await duplicatePlaylist(activePlaylist.id, name)
    } catch (error: unknown) {
      setActionError(messageOf(error))
      throw error
    }
  }

  const handleDelete = async (): Promise<void> => {
    setActionError(null)
    try {
      await removePlaylist(activePlaylist.id)
    } catch (error: unknown) {
      setActionError(messageOf(error))
      throw error
    }
  }

  const duplicateName = makeCopyName(activePlaylist.name, t('playlist.copySuffix'))

  return (
    <section
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-canvas"
      data-testid="playlist-panel"
      data-file-drop-playlist={activePlaylist.id}
    >
      <div className="paper-texture pointer-events-none absolute inset-0 opacity-75" aria-hidden />
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden px-6 py-6 md:px-8 md:py-7">
        <header className="flex shrink-0 flex-wrap items-start justify-between gap-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="h-px w-6 bg-accent/70" />
              <span className="text-[10px] uppercase tracking-[0.3em] text-muted">
                {t('nav.playlists')}
              </span>
            </div>
            <h1 className="mt-2 flex items-center gap-3 font-serif text-[32px] font-semibold leading-[1.15] tracking-[0.04em] text-ink">
              <span className="truncate" data-testid="playlist-title">
                {activePlaylist.name}
              </span>
              {loading ? (
                <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-muted/60" />
              ) : null}
            </h1>
            <p className="mt-1.5 text-[12px] tracking-[0.04em] text-muted">
              {t('library.groupCount', { count: activePlaylist.trackCount })}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => setAddOpen(true)} data-testid="playlist-add-tracks">
              <Plus className="h-4 w-4" />
              {t('playlist.addTracks')}
            </Button>
            <Button
              variant="outline"
              size="icon"
              onClick={() => setNameMode('rename')}
              aria-label={t('playlist.rename')}
              title={t('playlist.rename')}
              data-testid="playlist-rename"
            >
              <Pencil className="h-4 w-4" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              onClick={() => setNameMode('duplicate')}
              aria-label={t('playlist.duplicate')}
              title={t('playlist.duplicate')}
              data-testid="playlist-duplicate"
            >
              <Copy className="h-4 w-4" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              onClick={() => setDeleteOpen(true)}
              aria-label={t('playlist.delete')}
              title={t('playlist.delete')}
              className="hover:border-accent/50 hover:text-accent"
              data-testid="playlist-delete"
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </header>

        <div className="mt-5 flex shrink-0 flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted/70" />
            <Input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder={t('playlist.searchPlaceholder')}
              aria-label={t('playlist.searchPlaceholder')}
              className="pl-9"
              data-testid="playlist-search"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <label className="sr-only" htmlFor="playlist-sort">
              {t('library.sortLabel')}
            </label>
            <select
              id="playlist-sort"
              value={sortBy}
              onChange={(event) => handleSortChange(event.target.value as PlaylistSortField)}
              className="h-8 rounded-[3px] border border-line bg-surface/60 px-2 text-[11px] text-ink outline-none transition-colors hover:border-accent/40 focus:border-accent/60"
              data-testid="playlist-sort"
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleSortDirection}
              disabled={sortBy === 'manual'}
              aria-label={t(
                sortDirection === 'asc' ? 'library.sortDescending' : 'library.sortAscending'
              )}
              title={t(
                sortDirection === 'asc' ? 'library.sortDescending' : 'library.sortAscending'
              )}
              className="grid h-8 w-8 place-items-center rounded-[3px] border border-line bg-surface/60 text-muted transition-colors hover:border-accent/40 hover:text-ink disabled:pointer-events-none disabled:opacity-40"
              data-testid="playlist-sort-direction"
            >
              {sortDirection === 'asc' ? (
                <ArrowUp className="h-3.5 w-3.5" />
              ) : (
                <ArrowDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {error ? (
          <div
            role="alert"
            className="mt-3 flex shrink-0 items-start gap-2 rounded-[4px] border border-accent/40 bg-accent/5 px-3 py-2.5 text-[11px] leading-5 text-accent"
            data-testid="playlist-error"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1 break-words">{error}</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void loadItems(true).catch(() => undefined)}
              data-testid="playlist-error-retry"
            >
              {t('common.retry')}
            </Button>
          </div>
        ) : null}

        <div className="mt-3 flex shrink-0 items-center justify-between gap-2 rounded-[3px] border border-line/70 bg-surface/40 px-3 py-2 text-[11px] text-muted">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={allLoadedSelected}
              onChange={(event) => {
                setActionError(null)
                if (event.target.checked) {
                  selectAllLoaded()
                } else {
                  clearSelection()
                }
              }}
              aria-label={t('playlist.selectAll')}
              className="h-3.5 w-3.5 accent-accent"
              data-testid="playlist-toggle-all"
            />
            <span>
              {selectedCount > 0
                ? t('playlist.selectedCount', { count: selectedCount })
                : t('playlist.selectAll')}
            </span>
          </label>
          <div className="flex items-center gap-2">
            {selectedCount > 0 ? (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => clearSelection()}
                  data-testid="playlist-clear-selection"
                >
                  {t('playlist.clearSelection')}
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => void handleRemoveSelected().catch(() => undefined)}
                  data-testid="playlist-remove-selected"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t('playlist.removeSelected')}
                </Button>
              </>
            ) : null}
          </div>
        </div>

        {showUndo ? (
          <div
            role="status"
            className="mt-3 flex shrink-0 items-center justify-between gap-3 rounded-[3px] border border-celadon/50 bg-celadon/10 px-3 py-2 text-[11px] text-ink"
            data-testid="playlist-undo-bar"
          >
            <span>{t('playlist.removed', { count: lastRemoved.items.length })}</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void handleUndo()}
              data-testid="playlist-undo-remove"
            >
              <Undo2 className="h-3.5 w-3.5" />
              {t('playlist.undo')}
            </Button>
          </div>
        ) : null}

        <div
          ref={listScrollerRef}
          className="mt-2 min-h-0 flex-1 overflow-y-auto rounded-[4px] border border-line/70"
        >
          {loading && items.length === 0 ? (
            <div
              className="flex h-full min-h-[240px] items-center justify-center text-muted/60"
              data-testid="playlist-loading"
            >
              <LoaderCircle className="h-5 w-5 animate-spin" />
            </div>
          ) : items.length === 0 ? (
            <div
              className="flex h-full min-h-[240px] flex-col items-center justify-center px-6 py-12 text-center"
              data-testid="playlist-empty"
            >
              <Music2 className="h-6 w-6 text-muted/50" />
              <p className="mt-3 font-serif text-lg text-ink">
                {search ? t('library.noResultsTitle') : t('playlist.emptyTitle')}
              </p>
              <p className="mt-2 max-w-[360px] text-[12px] leading-6 text-muted">
                {search ? t('library.noResultsDescription') : t('playlist.emptyDescription')}
              </p>
              {!search ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-4"
                  onClick={() => setAddOpen(true)}
                  data-testid="playlist-empty-add"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {t('playlist.addTracks')}
                </Button>
              ) : null}
            </div>
          ) : (
            <VirtualList
              itemCount={items.length}
              rowHeight={PLAYLIST_ROW_HEIGHT}
              scrollRef={listScrollerRef}
              renderRow={(index) => {
                const item = items[index]
                if (!item) return null
                const selected = selectedIds.has(item.itemId)
                const isDragging = draggingId === item.itemId
                const drop = dropTarget?.itemId === item.itemId ? dropTarget.position : null
                return (
                  <TrackContextMenu trackId={item.track.id} disabled={item.track.missing}>
                    <div
                      role="listitem"
                      draggable={canDrag}
                      onDragStart={(event) => handleDragStart(event, item.itemId)}
                      onDragOver={(event) => handleDragOver(event, item.itemId)}
                      onDrop={(event) => handleDrop(event, item.itemId)}
                      onDragEnd={handleDragEnd}
                      onDoubleClick={() => {
                        if (!item.track.missing) handlePlayItem(item)
                      }}
                      title={canDrag ? t('playlist.dragHint') : undefined}
                      data-testid={`playlist-item-${item.itemId}`}
                      className={cn(
                        'group relative flex h-full items-center gap-3 border-b border-line/50 px-3 py-2.5 transition-colors hover:bg-hover/60',
                        selected && 'bg-active/70',
                        isDragging && 'opacity-40',
                        item.track.missing && 'opacity-55'
                      )}
                    >
                      {drop === 'before' ? (
                        <span className="pointer-events-none absolute left-0 right-0 top-0 z-10 h-0.5 bg-accent" />
                      ) : null}
                      {drop === 'after' ? (
                        <span className="pointer-events-none absolute bottom-0 left-0 right-0 z-10 h-0.5 bg-accent" />
                      ) : null}
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => toggleSelected(item.itemId)}
                        aria-label={item.track.title}
                        className="h-3.5 w-3.5 shrink-0 accent-accent"
                        data-testid={`playlist-item-checkbox-${item.itemId}`}
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={item.track.missing}
                        onClick={() => handlePlayItem(item)}
                        aria-label={`${t('player.play')} ${item.track.title}`}
                        title={t('player.play')}
                        className="h-7 w-7 shrink-0"
                        data-testid={`playlist-play-${item.itemId}`}
                      >
                        <Play className="h-3.5 w-3.5" />
                      </Button>
                      {canDrag ? (
                        <GripVertical
                          className="h-3.5 w-3.5 shrink-0 cursor-grab text-muted/50 active:cursor-grabbing"
                          aria-hidden
                        />
                      ) : null}
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-[13px] text-ink">{item.track.title}</span>
                          <span className="shrink-0 rounded-[2px] border border-line/80 bg-canvas/60 px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.08em] text-muted">
                            {item.track.format}
                          </span>
                          {item.track.missing ? (
                            <span className="shrink-0 rounded-[2px] bg-accent/10 px-1.5 py-0.5 text-[9px] text-accent">
                              {t('playlist.missing')}
                            </span>
                          ) : null}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-muted">
                          {item.track.artist || t('library.unknownArtist')}
                          <span className="mx-1.5 text-muted/40">·</span>
                          {item.track.album || t('library.unknownAlbum')}
                        </span>
                      </span>
                      <span className="hidden shrink-0 text-[11px] text-muted sm:block">
                        {item.track.albumArtist || ''}
                      </span>
                      <span className="w-12 shrink-0 text-right font-mono text-[11px] text-muted">
                        {formatDuration(item.track.durationMs)}
                      </span>
                    </div>
                  </TrackContextMenu>
                )
              }}
              role="list"
              ariaLabel={t('playlist.trackListLabel')}
              testId="playlist-items"
            />
          )}
        </div>

        <div className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-3">
          <p className="text-[10px] text-muted/70">
            {t('library.showing', { shown: items.length, total })}
          </p>
          <div className="flex items-center gap-2">
            {canDrag ? (
              <span className="text-[10px] text-muted/60">{t('playlist.dragHint')}</span>
            ) : null}
            {items.length < total ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleLoadMore()}
                disabled={loadingMore}
                data-testid="playlist-load-more"
              >
                {loadingMore ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : null}
                {t('library.loadMore')}
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {addOpen ? (
        <AddTracksDialog
          playlistId={activePlaylist.id}
          playlistName={activePlaylist.name}
          onOpenChange={(open) => {
            if (!open) setAddOpen(false)
          }}
        />
      ) : null}

      {nameMode ? (
        <PlaylistNameDialog
          mode={nameMode}
          initialValue={nameMode === 'duplicate' ? duplicateName : activePlaylist.name}
          onOpenChange={(open) => {
            if (!open) setNameMode(null)
          }}
          onSubmit={nameMode === 'rename' ? handleRename : handleDuplicate}
        />
      ) : null}

      {deleteOpen ? (
        <ConfirmDialog
          title={t('playlist.deleteTitle')}
          description={t('playlist.deleteDescription', { name: activePlaylist.name })}
          confirmLabel={t('playlist.deleteConfirm')}
          cancelLabel={t('common.cancel')}
          danger
          onOpenChange={(open) => {
            if (!open) setDeleteOpen(false)
          }}
          onConfirm={handleDelete}
        />
      ) : null}
    </section>
  )
}
