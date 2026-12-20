import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  FilePlus,
  FolderPlus,
  LoaderCircle,
  RefreshCw,
  Search,
  SearchX
} from 'lucide-react'
import type { LibraryGroup, LibraryGroupView, SortDirection, TrackSortField } from '@shared/library'
import type { Track } from '@shared/types'
import { useI18n, type TranslationKey } from '@renderer/lib/i18n'
import { importPathsWithNotice } from '@renderer/lib/library-actions'
import { LIBRARY_VIEW_LABEL_KEYS } from '@renderer/lib/views'
import { useAppStore } from '@renderer/store/app-store'
import { useLibraryStore } from '@renderer/store/library-store'
import { usePlaybackStore } from '@renderer/store/playback-store'
import EmptyLibrary from './EmptyLibrary'
import LibraryGroups from './LibraryGroups'
import ScanStatus from './ScanStatus'
import { Button } from './ui/button'
import { Input } from './ui/input'

const TrackList = lazy(() => import('./TrackList'))

const PAGE_SIZE = 500

const SORT_OPTIONS: Array<{ value: TrackSortField; labelKey: TranslationKey }> = [
  { value: 'title', labelKey: 'library.sortTitle' },
  { value: 'artist', labelKey: 'library.sortArtist' },
  { value: 'album', labelKey: 'library.sortAlbum' },
  { value: 'year', labelKey: 'library.sortYear' },
  { value: 'durationMs', labelKey: 'library.sortDuration' },
  { value: 'addedAt', labelKey: 'library.sortAddedAt' }
]

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function NoResults({
  title,
  description
}: {
  title: string
  description: string
}): React.JSX.Element {
  return (
    <div
      className="mt-6 flex min-h-[280px] flex-col items-center justify-center rounded-[5px] border border-dashed border-line bg-surface/25 px-6 py-10 text-center"
      data-testid="library-no-results"
    >
      <SearchX className="h-7 w-7 text-muted/60" />
      <p className="mt-3 font-serif text-[18px] font-medium tracking-[0.04em] text-ink">{title}</p>
      <p className="mt-2 max-w-[420px] text-[12px] leading-6 text-muted">{description}</p>
    </div>
  )
}

export default function MainPanel(): React.JSX.Element {
  const { t } = useI18n()
  const config = useAppStore((state) => state.config)
  const view = config.layout.libraryView

  const directories = useLibraryStore((state) => state.directories)
  const summary = useLibraryStore((state) => state.summary)
  const scanning = useLibraryStore((state) => state.progress.active)
  const revision = useLibraryStore((state) => state.revision)
  const libraryInitialized = useLibraryStore((state) => state.initialized)
  const libraryError = useLibraryStore((state) => state.error)
  const addDirectories = useLibraryStore((state) => state.addDirectories)
  const initLibrary = useLibraryStore((state) => state.init)
  const playTrack = usePlaybackStore((state) => state.playTrack)
  const playTrackIds = usePlaybackStore((state) => state.playTrackIds)

  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [groupState, setGroupState] = useState<{
    view: LibraryGroupView
    group: LibraryGroup
  } | null>(null)
  const [groups, setGroups] = useState<LibraryGroup[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sortField, setSortField] = useState<TrackSortField>('title')
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc')
  const [, setPageVersion] = useState(0)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const pagesRef = useRef(new Map<number, Track[]>())
  const inFlightRef = useRef(new Set<number>())
  const loadGenerationRef = useRef(0)

  const group = groupState && view !== 'songs' && groupState.view === view ? groupState.group : null
  const groupView: LibraryGroupView | null = view === 'songs' ? null : (view as LibraryGroupView)
  const showTracks = view === 'songs' || group !== null

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 220)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  useEffect(() => {
    scrollerRef.current?.scrollTo({ top: 0 })
  }, [view, group, search, sortField, sortDirection])

  const getTrackAt = (index: number): Track | undefined =>
    pagesRef.current.get(Math.floor(index / PAGE_SIZE))?.[index % PAGE_SIZE]

  const handleRangeChange = useCallback(
    (start: number, end: number): void => {
      if (!showTracks || total === 0 || end <= start) return

      const firstPage = Math.floor(start / PAGE_SIZE)
      const lastPage = Math.floor((end - 1) / PAGE_SIZE)

      for (const page of [...pagesRef.current.keys()]) {
        if (page < firstPage - 1 || page > lastPage + 1) pagesRef.current.delete(page)
      }

      const generation = loadGenerationRef.current
      for (let page = firstPage; page <= lastPage; page += 1) {
        if (pagesRef.current.has(page) || inFlightRef.current.has(page)) continue
        inFlightRef.current.add(page)
        void window.biu.library
          .queryTracks({
            search,
            filter: group?.filter,
            sortBy: sortField,
            sortDirection,
            limit: PAGE_SIZE,
            offset: page * PAGE_SIZE
          })
          .then((result) => {
            if (loadGenerationRef.current !== generation) return
            inFlightRef.current.delete(page)
            pagesRef.current.set(page, result.items)
            setTotal(result.total)
            setPageVersion((version) => version + 1)
          })
          .catch((loadError: unknown) => {
            if (loadGenerationRef.current !== generation) return
            inFlightRef.current.delete(page)
            setError(errorMessage(loadError))
          })
      }
    },
    [group, search, showTracks, sortDirection, sortField, total]
  )

  useEffect(() => {
    let cancelled = false
    const generation = ++loadGenerationRef.current
    inFlightRef.current.clear()
    pagesRef.current.clear()

    const load = async (): Promise<void> => {
      setPageVersion((version) => version + 1)
      setError(null)
      setLoading(true)
      try {
        if (showTracks) {
          setTotal(0)
          const result = await window.biu.library.queryTracks({
            search,
            filter: group?.filter,
            sortBy: sortField,
            sortDirection,
            limit: PAGE_SIZE,
            offset: 0
          })
          if (cancelled || loadGenerationRef.current !== generation) return
          pagesRef.current.set(0, result.items)
          setTotal(result.total)
          setPageVersion((version) => version + 1)
        } else if (groupView) {
          setGroups([])
          const nextGroups = await window.biu.library.getGroups(groupView, search)
          if (cancelled || loadGenerationRef.current !== generation) return
          setGroups(nextGroups)
        }
      } catch (loadError) {
        if (!cancelled && loadGenerationRef.current === generation) {
          setError(errorMessage(loadError))
        }
      } finally {
        if (!cancelled && loadGenerationRef.current === generation) setLoading(false)
      }
    }

    void load()
    return () => {
      cancelled = true
      loadGenerationRef.current += 1
    }
  }, [group, groupView, revision, search, showTracks, sortDirection, sortField])

  const handleAddFolder = async (): Promise<void> => {
    try {
      const paths = await window.biu.dialogs.selectMusicFolders()
      if (paths.length === 0) return
      await addDirectories(paths)
    } catch (addError) {
      console.error('Failed to add music folders', addError)
    }
  }

  const handleImportFiles = async (): Promise<void> => {
    try {
      const paths = await window.biu.dialogs.selectMusicFiles()
      if (paths.length === 0) return
      const result = await importPathsWithNotice(paths)
      if (result && result.trackIds.length > 0) {
        await playTrackIds(result.trackIds)
      }
    } catch (importError) {
      console.error('Failed to import music files', importError)
    }
  }

  const handlePlay = (track: Track): void => {
    void playTrack(track.id, {
      search,
      filter: group?.filter,
      sortBy: sortField,
      sortDirection
    }).catch((playError: unknown) => {
      console.error('Failed to play track', playError)
    })
  }

  const title = group
    ? view === 'years' && group.filter.year === null
      ? t('library.unknownYear')
      : group.label
    : t(LIBRARY_VIEW_LABEL_KEYS[view])
  const subtitle = group
    ? t('library.groupCount', { count: group.count })
    : t('library.count', { tracks: summary.tracks, albums: summary.albums })

  const hasTracks = summary.tracks > 0
  const emptyLibrary = !hasTracks
  const noResults =
    hasTracks && !loading && !emptyLibrary && (showTracks ? total === 0 : groups.length === 0)
  const hasSearch = search.length > 0

  return (
    <section
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-canvas"
      data-testid="main-panel"
    >
      <div className="paper-texture pointer-events-none absolute inset-0 opacity-75" aria-hidden />

      <div
        ref={scrollerRef}
        data-testid="main-scroll"
        className="relative flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-6 md:px-8 md:py-7"
      >
        <header className="flex shrink-0 flex-wrap items-start justify-between gap-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="h-px w-6 bg-accent/70" />
              <span className="text-[10px] uppercase tracking-[0.3em] text-muted">
                {t('library.label')}
              </span>
            </div>
            {group ? (
              <button
                type="button"
                onClick={() => setGroupState(null)}
                className="mt-2 inline-flex items-center gap-1 text-[11px] text-muted transition-colors hover:text-accent"
                data-testid="library-back"
              >
                <ArrowLeft className="h-3 w-3" />
                {t('library.back')}
              </button>
            ) : null}
            <h1 className="mt-2 flex items-center gap-3 font-serif text-[32px] font-semibold leading-[1.15] tracking-[0.04em] text-ink">
              <span className="truncate">{title}</span>
              {loading ? (
                <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-muted/60" />
              ) : null}
            </h1>
            <p className="mt-1.5 text-[12px] tracking-[0.04em] text-muted">{subtitle}</p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="relative hidden w-56 md:block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted/70" />
              <Input
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder={t('library.searchPlaceholder')}
                aria-label={t('library.searchPlaceholder')}
                className="pl-9"
                data-testid="library-search"
              />
            </div>
            <Button
              size="sm"
              variant="outline"
              className="h-9"
              onClick={() => void handleImportFiles()}
              disabled={scanning}
              data-testid="import-music-files"
            >
              <FilePlus className="h-4 w-4" />
              <span className="hidden sm:inline">{t('library.importFiles')}</span>
            </Button>
            <Button
              size="sm"
              className="h-9"
              onClick={() => void handleAddFolder()}
              disabled={scanning}
              data-testid="add-music-folder"
            >
              <FolderPlus className="h-4 w-4" />
              <span className="hidden sm:inline">{t('library.addFolder')}</span>
            </Button>
          </div>
        </header>

        <ScanStatus />

        {error || libraryError ? (
          <div
            className="mt-4 flex items-start gap-2 rounded-[4px] border border-accent/40 bg-accent/5 px-3 py-2.5 text-[11px] leading-5 text-accent"
            role="alert"
            data-testid="library-error"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="break-words">{error ?? libraryError}</span>
          </div>
        ) : null}

        {!libraryInitialized ? (
          <div
            className="mt-7 flex min-h-[300px] flex-col items-center justify-center gap-3 rounded-[5px] border border-dashed border-line bg-surface/25 px-6 py-10 text-center"
            data-testid="library-loading"
          >
            <LoaderCircle className="h-5 w-5 animate-spin text-muted/60" />
            <p className="text-[12px] text-muted">
              {libraryError ? t('library.initError') : t('library.loading')}
            </p>
            {libraryError ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void initLibrary().catch(() => undefined)}
                data-testid="library-retry"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {t('common.retry')}
              </Button>
            ) : null}
          </div>
        ) : emptyLibrary ? (
          <EmptyLibrary onAddFolder={() => void handleAddFolder()} disabled={scanning} />
        ) : showTracks ? (
          <>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
              <p className="text-[10px] uppercase tracking-[0.24em] text-muted/70">
                {t('library.trackListLabel')}
              </p>
              <div className="flex items-center gap-1.5">
                <label className="sr-only" htmlFor="track-sort">
                  {t('library.sortLabel')}
                </label>
                <select
                  id="track-sort"
                  value={sortField}
                  onChange={(event) => setSortField(event.target.value as TrackSortField)}
                  className="h-8 rounded-[3px] border border-line bg-surface/60 px-2 text-[11px] text-ink outline-none transition-colors hover:border-accent/40 focus:border-accent/60"
                  data-testid="track-sort"
                >
                  {SORT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {t(option.labelKey)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() =>
                    setSortDirection((direction) => (direction === 'asc' ? 'desc' : 'asc'))
                  }
                  aria-label={t(
                    sortDirection === 'asc' ? 'library.sortDescending' : 'library.sortAscending'
                  )}
                  title={t(
                    sortDirection === 'asc' ? 'library.sortDescending' : 'library.sortAscending'
                  )}
                  className="grid h-8 w-8 place-items-center rounded-[3px] border border-line bg-surface/60 text-muted transition-colors hover:border-accent/40 hover:text-ink"
                  data-testid="track-sort-direction"
                >
                  {sortDirection === 'asc' ? (
                    <ArrowUp className="h-3.5 w-3.5" />
                  ) : (
                    <ArrowDown className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            {loading && total === 0 ? (
              <div className="mt-10 flex justify-center py-10 text-muted/60">
                <LoaderCircle className="h-5 w-5 animate-spin" />
              </div>
            ) : noResults ? (
              <NoResults
                title={hasSearch ? t('library.noResultsTitle') : t('library.noGroupTracksTitle')}
                description={t('library.noResultsDescription')}
              />
            ) : (
              <Suspense
                fallback={
                  <div className="mt-10 flex justify-center py-10 text-muted/60">
                    <LoaderCircle className="h-5 w-5 animate-spin" />
                  </div>
                }
              >
                <TrackList
                  total={total}
                  getTrack={getTrackAt}
                  scrollRef={scrollerRef}
                  onPlay={handlePlay}
                  onRangeChange={handleRangeChange}
                />
              </Suspense>
            )}
          </>
        ) : (
          <>
            {loading && groups.length === 0 ? (
              <div className="mt-10 flex justify-center py-10 text-muted/60">
                <LoaderCircle className="h-5 w-5 animate-spin" />
              </div>
            ) : noResults ? (
              <NoResults
                title={hasSearch ? t('library.noResultsTitle') : t('library.noGroupsTitle')}
                description={
                  hasSearch ? t('library.noResultsDescription') : t('library.noGroupsDescription')
                }
              />
            ) : (
              <LibraryGroups
                view={groupView ?? 'albums'}
                groups={groups}
                onSelect={(nextGroup) => {
                  if (groupView) setGroupState({ view: groupView, group: nextGroup })
                }}
              />
            )}
          </>
        )}

        {directories.length > 0 && hasTracks ? (
          <p className="mt-6 text-[10px] text-muted/60">
            {t('library.directoryCount', { count: directories.length })}
          </p>
        ) : null}
      </div>
    </section>
  )
}
