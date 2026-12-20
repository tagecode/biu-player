import { AudioLines, X } from 'lucide-react'
import { useI18n } from '@renderer/lib/i18n'
import { useAppStore } from '@renderer/store/app-store'
import { Switch } from './ui/switch'

export default function LyricsPanel(): React.JSX.Element {
  const { t } = useI18n()
  const config = useAppStore((state) => state.config)
  const updateConfig = useAppStore((state) => state.updateConfig)
  const toggleLyrics = useAppStore((state) => state.toggleLyrics)

  return (
    <aside
      className="relative flex min-h-0 shrink-0 flex-col border-l border-line/80 bg-surface/30 backdrop-blur-sm"
      style={{ width: config.layout.lyricsWidth }}
      data-testid="lyrics-panel"
    >
      <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line/70 px-4">
        <div className="min-w-0">
          <p className="text-[8px] uppercase tracking-[0.32em] text-muted/75">
            {t('lyrics.subtitle')}
          </p>
          <h2 className="mt-0.5 font-serif text-[15px] font-semibold tracking-[0.18em] text-ink">
            {t('lyrics.title')}
          </h2>
        </div>
        <button
          type="button"
          aria-label={t('titlebar.toggleLyrics')}
          title={t('titlebar.toggleLyrics')}
          onClick={() => void toggleLyrics()}
          className="grid h-7 w-7 place-items-center rounded-[3px] text-muted transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 px-4 pt-3">
        <span className="text-[10px] tracking-[0.06em] text-muted">{t('lyrics.sync')}</span>
        <Switch
          checked={config.lyrics.syncEnabled}
          onCheckedChange={(checked) => {
            void updateConfig({ lyrics: { syncEnabled: checked } }).catch((error: unknown) =>
              console.error(error)
            )
          }}
          aria-label={t('lyrics.sync')}
          data-testid="lyrics-sync"
        />
      </div>

      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-10 text-center">
        <div className="grid h-14 w-14 place-items-center rounded-full border border-line/90 bg-surface/55">
          <AudioLines className="h-5 w-5 text-muted/80" />
        </div>
        <p className="mt-5 font-serif text-[17px] font-semibold tracking-[0.06em] text-ink">
          {t('lyrics.emptyTitle')}
        </p>
        <p className="mt-2 max-w-[230px] text-[11px] leading-6 text-muted">
          {t('lyrics.emptyDescription')}
        </p>
        <div className="mt-8 w-40 space-y-3 opacity-60" aria-hidden>
          <div className="mx-auto h-px w-4/5 bg-line" />
          <div className="mx-auto h-px w-full bg-line" />
          <div className="mx-auto h-px w-3/5 bg-line" />
          <div className="mx-auto h-px w-4/5 bg-line" />
          <div className="mx-auto h-px w-2/5 bg-line" />
        </div>
      </div>
    </aside>
  )
}
