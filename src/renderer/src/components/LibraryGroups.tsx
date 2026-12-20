import { Calendar, Disc3, Folder, Tag, User, Users, type LucideIcon } from 'lucide-react'
import type { LibraryGroup, LibraryGroupView } from '@shared/library'
import { useI18n } from '@renderer/lib/i18n'
import { cn } from '@renderer/lib/utils'

const VIEW_ICONS: Record<LibraryGroupView, LucideIcon> = {
  albums: Disc3,
  artists: User,
  'album-artists': Users,
  genres: Tag,
  years: Calendar,
  folders: Folder
}

interface LibraryGroupsProps {
  view: LibraryGroupView
  groups: LibraryGroup[]
  onSelect: (group: LibraryGroup) => void
}

export default function LibraryGroups({
  view,
  groups,
  onSelect
}: LibraryGroupsProps): React.JSX.Element {
  const { t } = useI18n()
  const Icon = VIEW_ICONS[view]

  return (
    <div
      className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-3"
      data-testid="library-groups"
    >
      {groups.map((group) => (
        <button
          key={group.key}
          type="button"
          onClick={() => onSelect(group)}
          data-testid={`library-group-${group.key}`}
          className={cn(
            'group relative flex min-h-[88px] items-center gap-4 overflow-hidden rounded-[5px] border border-line/80 bg-surface/55 px-4 py-3.5 text-left transition-all',
            'hover:-translate-y-0.5 hover:border-accent/40 hover:bg-surface hover:shadow-[0_14px_34px_-26px_rgba(35,32,24,0.7)]'
          )}
        >
          <span
            className="paper-texture pointer-events-none absolute inset-0 opacity-40"
            aria-hidden
          />
          <span className="relative grid h-11 w-11 shrink-0 place-items-center rounded-full border border-line/80 bg-canvas/70 font-serif text-[18px] text-accent/85 transition-colors group-hover:border-accent/40">
            {view === 'artists' || view === 'album-artists' ? (
              <span>{group.label.slice(0, 1).toLocaleUpperCase()}</span>
            ) : view === 'years' && group.filter.year !== null ? (
              <span className="text-[13px] tracking-tight">{group.label.slice(-2)}</span>
            ) : (
              <Icon className="h-[18px] w-[18px]" />
            )}
          </span>

          <span className="relative min-w-0 flex-1">
            <span className="block truncate font-serif text-[15px] font-medium tracking-[0.02em] text-ink">
              {view === 'years' && group.filter.year === null
                ? t('library.unknownYear')
                : group.label}
            </span>
            <span className="mt-1 block truncate text-[11px] text-muted">
              {group.secondary ||
                (view === 'albums'
                  ? t('library.unknownArtist')
                  : t('library.groupCount', { count: group.count }))}
            </span>
          </span>

          <span className="relative shrink-0 rounded-full border border-line/70 px-2 py-0.5 font-mono text-[10px] text-muted">
            {group.count}
          </span>
        </button>
      ))}
    </div>
  )
}
