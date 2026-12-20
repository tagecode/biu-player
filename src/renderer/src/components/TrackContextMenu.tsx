import type { ReactNode } from 'react'
import * as ContextMenu from '@radix-ui/react-context-menu'
import { ChevronRight, ListMusic, ListPlus, ListStart, Plus } from 'lucide-react'
import { useI18n } from '@renderer/lib/i18n'
import { useNoticeStore } from '@renderer/store/notice-store'
import { usePlaybackStore } from '@renderer/store/playback-store'
import { usePlaylistStore } from '@renderer/store/playlist-store'

interface TrackContextMenuProps {
  trackId: number
  disabled?: boolean
  children: ReactNode
}

const ITEM_CLASS =
  'flex cursor-default select-none items-center gap-2 rounded-[3px] px-2 py-1.5 text-[12px] text-ink outline-none data-[highlighted]:bg-hover data-[disabled]:pointer-events-none data-[disabled]:opacity-40'

export default function TrackContextMenu({
  trackId,
  disabled = false,
  children
}: TrackContextMenuProps): React.JSX.Element {
  const { t } = useI18n()
  const playlists = usePlaylistStore((state) => state.playlists)

  const run = (action: () => Promise<void>): void => {
    void action().catch((error: unknown) => console.error('Queue action failed', error))
  }

  const addToPlaylist = (playlistId: number, playlistName: string): Promise<void> =>
    usePlaylistStore
      .getState()
      .addTracks(playlistId, [trackId])
      .then((result) => {
        useNoticeStore.getState().setNotice(
          t('notice.playlistAdded', {
            name: playlistName,
            added: result.added,
            duplicates: result.duplicates
          })
        )
      })

  const addToQueue = (): Promise<void> => usePlaybackStore.getState().enqueue([trackId], 'end')

  const playNext = (): Promise<void> => usePlaybackStore.getState().enqueue([trackId], 'next')

  const insertNow = async (): Promise<void> => {
    const store = usePlaybackStore.getState()
    await store.enqueue([trackId], 'next')
    await store.playQueueItem(0)
  }

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className="z-50 min-w-[180px] rounded-[4px] border border-line bg-surface p-1.5 text-ink shadow-[0_20px_50px_-18px_rgba(0,0,0,0.5)]"
          data-testid="track-context-menu"
        >
          <ContextMenu.Label className="px-2 py-1 text-[9px] uppercase tracking-[0.22em] text-muted/70">
            {t('queue.actionsLabel')}
          </ContextMenu.Label>
          <ContextMenu.Item
            disabled={disabled}
            className={ITEM_CLASS}
            onSelect={() => run(playNext)}
            data-testid="queue-action-play-next"
          >
            <ListStart className="h-3.5 w-3.5 text-muted" />
            {t('queue.playNext')}
          </ContextMenu.Item>
          <ContextMenu.Item
            disabled={disabled}
            className={ITEM_CLASS}
            onSelect={() => run(insertNow)}
            data-testid="queue-action-insert-now"
          >
            <ListMusic className="h-3.5 w-3.5 text-muted" />
            {t('queue.insertNow')}
          </ContextMenu.Item>
          <ContextMenu.Item
            disabled={disabled}
            className={ITEM_CLASS}
            onSelect={() => run(addToQueue)}
            data-testid="queue-action-add-to-queue"
          >
            <Plus className="h-3.5 w-3.5 text-muted" />
            {t('queue.addToQueue')}
          </ContextMenu.Item>
          <ContextMenu.Separator className="my-1 h-px bg-line/70" />
          <ContextMenu.Sub>
            <ContextMenu.SubTrigger
              disabled={disabled}
              className={ITEM_CLASS}
              data-testid="playlist-action-add"
            >
              <ListPlus className="h-3.5 w-3.5 text-muted" />
              {t('queue.addToPlaylist')}
              <ChevronRight className="ml-auto h-3 w-3 text-muted/70" />
            </ContextMenu.SubTrigger>
            <ContextMenu.Portal>
              <ContextMenu.SubContent
                className="z-50 min-w-[190px] rounded-[4px] border border-line bg-surface p-1.5 text-ink shadow-[0_20px_50px_-18px_rgba(0,0,0,0.5)]"
                data-testid="playlist-action-menu"
              >
                {playlists.length === 0 ? (
                  <ContextMenu.Item disabled className={ITEM_CLASS}>
                    {t('playlist.noneForMenu')}
                  </ContextMenu.Item>
                ) : (
                  playlists.map((playlist) => (
                    <ContextMenu.Item
                      key={playlist.id}
                      disabled={disabled}
                      className={ITEM_CLASS}
                      onSelect={() => run(() => addToPlaylist(playlist.id, playlist.name))}
                      data-testid={`playlist-action-${playlist.id}`}
                    >
                      <ListMusic className="h-3.5 w-3.5 text-muted" />
                      <span className="min-w-0 truncate">{playlist.name}</span>
                    </ContextMenu.Item>
                  ))
                )}
              </ContextMenu.SubContent>
            </ContextMenu.Portal>
          </ContextMenu.Sub>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
