import {
  Calendar,
  Disc,
  Folder,
  ListMusic,
  Music2,
  Plus,
  Settings,
  Tag,
  User,
  Users,
  type LucideIcon
} from 'lucide-react'
import type { LibraryView } from '@shared/types'
import { useI18n } from '@renderer/lib/i18n'
import { LIBRARY_VIEW_LABEL_KEYS } from '@renderer/lib/views'
import { cn } from '@renderer/lib/utils'
import { useAppStore } from '@renderer/store/app-store'
import { useLibraryStore } from '@renderer/store/library-store'

const NAV_ITEMS: Array<{ view: LibraryView; icon: LucideIcon }> = [
  { view: 'songs', icon: Music2 },
  { view: 'albums', icon: Disc },
  { view: 'artists', icon: User },
  { view: 'album-artists', icon: Users },
  { view: 'genres', icon: Tag },
  { view: 'years', icon: Calendar },
  { view: 'folders', icon: Folder }
]

export default function Sidebar(): React.JSX.Element {
  const { t } = useI18n()
  const config = useAppStore((state) => state.config)
  const setLibraryView = useAppStore((state) => state.setLibraryView)
  const setSettingsOpen = useAppStore((state) => state.setSettingsOpen)
  const summary = useLibraryStore((state) => state.summary)
  const progress = useLibraryStore((state) => state.progress)

  return (
    <aside
      className="relative flex min-h-0 shrink-0 flex-col border-r border-line/80 bg-surface/55 backdrop-blur-sm"
      style={{ width: config.layout.sidebarWidth }}
      data-testid="sidebar"
    >
      <div className="flex h-14 shrink-0 items-center gap-2 px-5">
        <span className="h-px w-5 bg-accent/70" />
        <span className="font-serif text-sm font-semibold tracking-[0.22em] text-ink">
          {t('nav.library')}
        </span>
      </div>

      <div className="flex items-center gap-2 px-5 pb-3 text-[10px] tracking-[0.04em] text-muted/75">
        <span
          className={cn(
            'h-1.5 w-1.5 shrink-0 rounded-full',
            progress.active ? 'animate-pulse bg-accent' : 'bg-celadon'
          )}
        />
        <span className="truncate">
          {t('library.count', { tracks: summary.tracks, albums: summary.albums })}
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        <nav aria-label={t('nav.library')} className="space-y-0.5">
          {NAV_ITEMS.map(({ view, icon: Icon }) => {
            const active = config.layout.libraryView === view
            return (
              <button
                key={view}
                type="button"
                aria-current={active ? 'page' : undefined}
                data-testid={`nav-${view}`}
                onClick={() => {
                  void setLibraryView(view).catch((error: unknown) => console.error(error))
                }}
                className={cn(
                  'relative flex w-full items-center gap-3 rounded-[3px] px-3 py-2 text-left text-[13px] transition-colors',
                  active
                    ? 'bg-active font-medium text-accent'
                    : 'text-muted hover:bg-hover hover:text-ink'
                )}
              >
                {active ? (
                  <span className="absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 bg-accent" />
                ) : null}
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{t(LIBRARY_VIEW_LABEL_KEYS[view])}</span>
              </button>
            )
          })}
        </nav>

        <div className="my-5 h-px bg-line/80" />

        <div className="flex items-center justify-between px-3">
          <span className="font-serif text-[12px] font-semibold tracking-[0.18em] text-ink">
            {t('nav.playlists')}
          </span>
          <button
            type="button"
            aria-label={t('nav.playlists')}
            title={t('nav.playlistsSoon')}
            disabled
            className="grid h-6 w-6 place-items-center rounded-[3px] text-muted/60"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="mt-3 rounded-[4px] border border-dashed border-line/90 px-3 py-5 text-center">
          <ListMusic className="mx-auto h-5 w-5 text-muted/60" />
          <p className="mt-2 text-[11px] leading-5 text-muted/80">{t('nav.noPlaylists')}</p>
        </div>
      </div>

      <div className="shrink-0 border-t border-line/80 p-3">
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="flex w-full items-center gap-3 rounded-[3px] px-3 py-2 text-left text-[13px] text-muted transition-colors hover:bg-hover hover:text-ink"
        >
          <Settings className="h-4 w-4" />
          <span>{t('nav.settings')}</span>
        </button>
        <div className="mt-2 flex items-center gap-2 px-3">
          <span className="h-1.5 w-1.5 rounded-full bg-celadon" />
          <span className="truncate text-[10px] tracking-[0.06em] text-muted/75">
            {t('nav.offline')}
          </span>
        </div>
      </div>
    </aside>
  )
}
