import { Folder, HardDrive } from 'lucide-react'
import { useI18n } from '@renderer/lib/i18n'
import { Button } from './ui/button'

interface EmptyLibraryProps {
  onAddFolder: () => void
  disabled?: boolean
}

export default function EmptyLibrary({
  onAddFolder,
  disabled
}: EmptyLibraryProps): React.JSX.Element {
  const { t, language } = useI18n()
  const isChinese = language === 'zh-CN' || language === 'zh-TW'

  return (
    <section
      className="relative mt-7 flex min-h-[430px] flex-1 items-center justify-center overflow-hidden rounded-[6px] border border-line/80 bg-surface/35 px-6 py-12"
      data-testid="empty-library"
    >
      <div className="paper-texture pointer-events-none absolute inset-0 opacity-60" aria-hidden />
      {isChinese ? (
        <span className="vertical-rl pointer-events-none absolute right-5 top-1/2 hidden -translate-y-1/2 font-serif text-[10px] tracking-[0.45em] text-muted/50 xl:block">
          {t('app.motto')}
        </span>
      ) : null}

      <div className="relative flex w-full max-w-[560px] flex-col items-center text-center">
        <div className="relative h-[208px] w-[208px]" aria-hidden>
          <div className="absolute inset-0 rounded-full border border-line/70" />
          <div className="absolute inset-[18px] rounded-full border border-line/50" />
          <div
            className="absolute inset-[34px] rounded-full shadow-[0_24px_50px_-18px_rgba(35,32,24,0.35)]"
            style={{
              background:
                'radial-gradient(circle at 36% 30%, rgba(255,255,255,0.16), transparent 24%), radial-gradient(circle at 50% 48%, #323b33 0%, #1e261f 56%, #101510 100%)'
            }}
          >
            <div
              className="absolute inset-0 rounded-full opacity-50"
              style={{
                background:
                  'repeating-radial-gradient(circle at center, transparent 0, transparent 5px, rgba(255,255,255,0.045) 6px, transparent 7px)'
              }}
            />
            <div className="absolute inset-[70px] rounded-full border border-gold/25 bg-accent/90 shadow-[0_0_0_5px_rgba(255,248,238,0.05)]">
              <span className="absolute inset-0 grid place-items-center font-serif text-[39px] font-medium leading-none text-accent-foreground">
                {t('brand.mark')}
              </span>
            </div>
            <span className="absolute left-[52px] top-[38px] h-2 w-2 rounded-full bg-white/25 blur-[2px]" />
          </div>
          <div className="absolute -left-3 bottom-3 h-8 w-8 rotate-[-8deg] rounded-[2px] border border-accent/35 bg-accent/10 shadow-[0_2px_0_rgba(0,0,0,0.03)]">
            <span className="grid h-full w-full place-items-center font-serif text-[11px] text-accent/75">
              {t('brand.seal')}
            </span>
          </div>
        </div>

        <p className="mt-7 text-[10px] uppercase tracking-[0.32em] text-muted/80">
          {t('library.emptyKicker')}
        </p>
        <h2 className="mt-3 font-serif text-[26px] font-semibold leading-tight tracking-[0.05em] text-ink">
          {t('library.emptyTitle')}
        </h2>
        <p className="mt-3 max-w-[420px] text-[13px] leading-6 text-muted">
          {t('library.emptyDescription')}
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Button onClick={onAddFolder} disabled={disabled} data-testid="empty-add-folder">
            <Folder className="h-4 w-4" />
            {t('library.addFolder')}
          </Button>
        </div>

        <div className="mt-7 flex items-center gap-2 text-[10px] leading-5 text-muted/70">
          <HardDrive className="h-3.5 w-3.5" />
          <span>{t('library.supportedFormats')}</span>
        </div>
      </div>
    </section>
  )
}
