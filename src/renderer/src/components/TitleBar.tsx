import { Copy, Minus, Moon, PanelLeft, PanelRight, Settings, Square, Sun, X } from 'lucide-react'
import { useI18n } from '@renderer/lib/i18n'
import { cn } from '@renderer/lib/utils'
import { useAppStore } from '@renderer/store/app-store'

interface IconButtonProps {
  label: string
  onClick?: () => void
  pressed?: boolean
  testId?: string
  children: React.ReactNode
  className?: string
}

function IconButton({
  label,
  onClick,
  pressed,
  testId,
  children,
  className
}: IconButtonProps): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      data-testid={testId}
      onClick={onClick}
      className={cn(
        'app-no-drag grid h-7 w-7 place-items-center rounded-[3px] text-muted transition-colors hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-ring',
        pressed && 'bg-hover text-ink',
        className
      )}
    >
      {children}
    </button>
  )
}

export default function TitleBar(): React.JSX.Element {
  const { t } = useI18n()
  const config = useAppStore((state) => state.config)
  const windowState = useAppStore((state) => state.windowState)
  const updateConfig = useAppStore((state) => state.updateConfig)
  const toggleSidebar = useAppStore((state) => state.toggleSidebar)
  const toggleLyrics = useAppStore((state) => state.toggleLyrics)
  const minimizeWindow = useAppStore((state) => state.minimizeWindow)
  const toggleMaximizeWindow = useAppStore((state) => state.toggleMaximizeWindow)
  const closeWindow = useAppStore((state) => state.closeWindow)
  const setSettingsOpen = useAppStore((state) => state.setSettingsOpen)

  const apply = (patch: Parameters<typeof updateConfig>[0]): void => {
    void updateConfig(patch).catch((error: unknown) => console.error(error))
  }

  return (
    <header
      className="app-drag relative z-30 flex h-11 shrink-0 select-none items-center justify-between border-b border-line/80 bg-surface/70 px-3 backdrop-blur-xl"
      data-testid="titlebar"
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest('button')) return
        void toggleMaximizeWindow()
      }}
    >
      <div className="flex min-w-0 items-center gap-3">
        <div className="grid h-6 w-6 shrink-0 place-items-center rounded-[2px] bg-accent font-serif text-[13px] font-semibold text-accent-foreground shadow-[inset_0_0_0_1px_rgba(255,255,255,0.18)]">
          {t('brand.mark')}
        </div>
        <div className="flex min-w-0 flex-col leading-none">
          <span className="truncate font-serif text-[12px] font-semibold tracking-[0.18em] text-ink">
            {t('app.name')}
          </span>
          <span className="mt-1 text-[8px] uppercase tracking-[0.3em] text-muted/80">
            {t('app.subtitle')}
          </span>
        </div>
        <span className="mx-1 hidden h-5 w-px bg-line lg:block" />
        <span className="hidden truncate text-[10px] tracking-[0.18em] text-muted lg:block">
          {t('app.tagline')}
        </span>
      </div>

      <div className="app-no-drag flex items-center gap-0.5">
        <IconButton
          label={t('titlebar.toggleSidebar')}
          pressed={config.layout.showSidebar}
          onClick={() => void toggleSidebar()}
          testId="toggle-sidebar"
        >
          <PanelLeft className="h-4 w-4" />
        </IconButton>
        <IconButton
          label={t('titlebar.toggleLyrics')}
          pressed={config.layout.showLyrics}
          onClick={() => void toggleLyrics()}
          testId="toggle-lyrics"
        >
          <PanelRight className="h-4 w-4" />
        </IconButton>
        <div className="mx-1.5 h-4 w-px bg-line" />
        <IconButton
          label={config.theme === 'light' ? t('titlebar.themeToDark') : t('titlebar.themeToLight')}
          onClick={() => apply({ theme: config.theme === 'light' ? 'dark' : 'light' })}
          testId="theme-toggle"
        >
          {config.theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
        </IconButton>
        <IconButton
          label={t('titlebar.settings')}
          onClick={() => setSettingsOpen(true)}
          testId="settings-open"
        >
          <Settings className="h-4 w-4" />
        </IconButton>
        <div className="mx-1.5 h-4 w-px bg-line" />

        <IconButton
          label={t('titlebar.minimize')}
          onClick={() => void minimizeWindow()}
          testId="window-minimize"
          className="w-9 rounded-[3px]"
        >
          <Minus className="h-3.5 w-3.5" />
        </IconButton>
        <IconButton
          label={windowState.isMaximized ? t('titlebar.restore') : t('titlebar.maximize')}
          onClick={() => void toggleMaximizeWindow()}
          testId="window-maximize"
          className="w-9 rounded-[3px]"
        >
          {windowState.isMaximized ? <Copy className="h-3 w-3" /> : <Square className="h-3 w-3" />}
        </IconButton>
        <IconButton
          label={t('titlebar.close')}
          onClick={() => void closeWindow()}
          testId="window-close"
          className="w-9 rounded-[3px] hover:bg-[#b33c31] hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </IconButton>
      </div>
    </header>
  )
}
