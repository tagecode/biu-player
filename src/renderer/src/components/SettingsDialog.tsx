import { useEffect, useState } from 'react'
import {
  Check,
  Database,
  Download,
  FileText,
  FolderPlus,
  HardDrive,
  Info,
  Languages,
  ListMusic,
  LoaderCircle,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  Settings2,
  Sun,
  Trash2,
  Volume2
} from 'lucide-react'
import type { AppConfig, DeepPartial, Language, PlaybackMode, ThemeName } from '@shared/types'
import { DEFAULT_CONFIG } from '@shared/config'
import { useI18n, type TranslationKey } from '@renderer/lib/i18n'
import { cn } from '@renderer/lib/utils'
import { useAppStore } from '@renderer/store/app-store'
import { useLibraryStore } from '@renderer/store/library-store'
import { usePlaybackStore } from '@renderer/store/playback-store'
import ConfirmDialog from './ConfirmDialog'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from './ui/dialog'
import { Button } from './ui/button'
import { Slider } from './ui/slider'
import { Switch } from './ui/switch'

interface RangeSettingProps {
  label: string
  value: number
  min: number
  max: number
  step: number
  format: (value: number) => string
  disabled?: boolean
  testId: string
  onCommit: (value: number) => void
}

function RangeSetting({
  label,
  value,
  min,
  max,
  step,
  format,
  disabled,
  testId,
  onCommit
}: RangeSettingProps): React.JSX.Element {
  const [draft, setDraft] = useState(value)

  return (
    <div className="flex items-center gap-4">
      <Slider
        value={[draft]}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        aria-label={label}
        data-testid={testId}
        onValueChange={(next) => {
          if (next[0] !== undefined) setDraft(next[0])
        }}
        onValueCommit={(next) => {
          const committed = next[0]
          if (committed !== undefined) onCommit(committed)
        }}
      />
      <span className="w-14 shrink-0 text-right font-mono text-[11px] text-muted">
        {format(draft)}
      </span>
    </div>
  )
}

function EffectBadge({
  kind,
  testId
}: {
  kind: 'immediate' | 'restart'
  testId?: string
}): React.JSX.Element {
  const { t } = useI18n()
  return (
    <span
      data-testid={testId}
      className="shrink-0 rounded-[2px] border border-line/70 px-1.5 py-0.5 text-[9px] font-normal normal-case tracking-[0.04em] text-muted"
    >
      {t(kind === 'immediate' ? 'settings.appliesImmediately' : 'settings.restartRequired')}
    </span>
  )
}

function SettingRow({
  label,
  hint,
  children
}: {
  label: string
  hint?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex items-center justify-between gap-6 py-3">
      <div className="min-w-0">
        <p className="text-[13px] text-ink">{label}</p>
        {hint ? <p className="mt-0.5 text-[11px] leading-5 text-muted">{hint}</p> : null}
      </div>
      <div className="w-[180px] shrink-0">{children}</div>
    </div>
  )
}

function SectionLabel({
  icon: Icon,
  badge,
  children
}: {
  icon: typeof Palette
  badge?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="mb-3 flex items-center gap-2">
      <Icon className="h-3.5 w-3.5 shrink-0 text-accent/80" />
      <h3 className="font-serif text-[13px] font-semibold tracking-[0.18em] text-ink">
        {children}
      </h3>
      {badge}
    </div>
  )
}

type SettingsSection =
  'general' | 'playback' | 'audio' | 'lyrics' | 'interface' | 'library' | 'data' | 'about'

const THEME_OPTIONS: Array<{
  value: ThemeName
  icon: typeof Sun
  labelKey: TranslationKey
  hintKey: TranslationKey
  swatch: string
}> = [
  {
    value: 'light',
    icon: Sun,
    labelKey: 'settings.themeLight',
    hintKey: 'settings.themeLightHint',
    swatch: 'linear-gradient(135deg, #efe7d5, #f8f3e8 55%, #b05645)'
  },
  {
    value: 'dark',
    icon: Moon,
    labelKey: 'settings.themeDark',
    hintKey: 'settings.themeDarkHint',
    swatch: 'linear-gradient(135deg, #0e130f, #1e271f 55%, #d47b63)'
  }
]

const LANGUAGE_OPTIONS: Array<{ value: Language; labelKey: TranslationKey }> = [
  { value: 'zh-CN', labelKey: 'settings.languageZhCN' },
  { value: 'zh-TW', labelKey: 'settings.languageZhTW' },
  { value: 'en-US', labelKey: 'settings.languageEnUS' }
]

const PLAYBACK_MODE_OPTIONS: Array<{ value: PlaybackMode; labelKey: TranslationKey }> = [
  { value: 'sequence', labelKey: 'player.modeSequence' },
  { value: 'repeat-all', labelKey: 'player.modeRepeatAll' },
  { value: 'repeat-one', labelKey: 'player.modeRepeatOne' },
  { value: 'shuffle', labelKey: 'player.modeShuffle' }
]

const SETTINGS_SECTIONS: Array<{
  id: SettingsSection
  labelKey: TranslationKey
  icon: typeof Palette
}> = [
  { id: 'general', labelKey: 'settings.categoryGeneral', icon: Settings2 },
  { id: 'playback', labelKey: 'settings.categoryPlayback', icon: ListMusic },
  { id: 'audio', labelKey: 'settings.categoryAudio', icon: Volume2 },
  { id: 'lyrics', labelKey: 'settings.categoryLyrics', icon: FileText },
  { id: 'interface', labelKey: 'settings.categoryInterface', icon: Monitor },
  { id: 'library', labelKey: 'settings.categoryLibrary', icon: HardDrive },
  { id: 'data', labelKey: 'settings.categoryData', icon: Database },
  { id: 'about', labelKey: 'settings.categoryAbout', icon: Info }
]

const OPEN_SOURCE_LICENSES: Array<{ name: string; license: string }> = [
  { name: 'Electron', license: 'MIT' },
  { name: 'Chromium', license: 'BSD-3-Clause' },
  { name: 'Node.js', license: 'MIT' },
  { name: 'React', license: 'MIT' },
  { name: 'Zustand', license: 'MIT' },
  { name: 'Radix UI', license: 'MIT' },
  { name: 'Tailwind CSS', license: 'MIT' },
  { name: 'lucide-react', license: 'ISC' },
  { name: 'FFmpeg', license: 'LGPL-2.1-or-later' },
  { name: 'miniaudio', license: 'MIT-0' },
  { name: 'nlohmann/json', license: 'MIT' },
  { name: 'chardet', license: 'MIT' },
  { name: 'better-sqlite3', license: 'MIT' },
  { name: 'music-metadata', license: 'MIT' },
  { name: 'pinyin-pro', license: 'MIT' },
  { name: 'electron-log', license: 'MIT' },
  { name: 'fflate', license: 'MIT' },
  { name: 'Noto Serif CJK SC', license: 'OFL-1.1' }
]

export default function SettingsDialog(): React.JSX.Element {
  const { t, language } = useI18n()
  const config = useAppStore((state) => state.config)
  const appInfo = useAppStore((state) => state.appInfo)
  const settingsOpen = useAppStore((state) => state.settingsOpen)
  const setSettingsOpen = useAppStore((state) => state.setSettingsOpen)
  const updateConfig = useAppStore((state) => state.updateConfig)

  const directories = useLibraryStore((state) => state.directories)
  const summary = useLibraryStore((state) => state.summary)
  const progress = useLibraryStore((state) => state.progress)
  const addDirectories = useLibraryStore((state) => state.addDirectories)
  const removeDirectory = useLibraryStore((state) => state.removeDirectory)
  const startScan = useLibraryStore((state) => state.startScan)

  const devices = usePlaybackStore((state) => state.devices)
  const deviceEvent = usePlaybackStore((state) => state.deviceEvent)
  const refreshDevices = usePlaybackStore((state) => state.refreshDevices)
  const selectDevice = usePlaybackStore((state) => state.selectDevice)
  const playbackMode = usePlaybackStore((state) => state.mode)
  const playbackVolume = usePlaybackStore((state) => state.volume)
  const playbackMuted = usePlaybackStore((state) => state.muted)
  const setPlaybackMode = usePlaybackStore((state) => state.setMode)
  const setPlaybackVolume = usePlaybackStore((state) => state.setVolume)
  const setPlaybackMuted = usePlaybackStore((state) => state.setMuted)

  const [activeSection, setActiveSection] = useState<SettingsSection>('general')
  const [resetOpen, setResetOpen] = useState(false)
  const [libraryError, setLibraryError] = useState<string | null>(null)
  const [audioError, setAudioError] = useState<string | null>(null)
  const [playbackError, setPlaybackError] = useState<string | null>(null)
  const [libraryBusy, setLibraryBusy] = useState(false)
  const [diagnosticsBusy, setDiagnosticsBusy] = useState(false)
  const [diagnosticsError, setDiagnosticsError] = useState<string | null>(null)
  const [diagnosticsResult, setDiagnosticsResult] = useState<{
    path: string
    files: number
    bytes: number
    redacted: boolean
  } | null>(null)
  const [redactDiagnostics, setRedactDiagnostics] = useState(true)

  const patch = (next: DeepPartial<AppConfig>): void => {
    void updateConfig(next).catch((error: unknown) =>
      console.error('Failed to update config', error)
    )
  }

  const handleAddFolder = async (): Promise<void> => {
    if (progress.active || libraryBusy) return
    setLibraryError(null)
    setLibraryBusy(true)
    try {
      const paths = await window.biu.dialogs.selectMusicFolders()
      if (paths.length > 0) await addDirectories(paths)
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : String(error))
    } finally {
      setLibraryBusy(false)
    }
  }

  const handleRemoveDirectory = async (id: number): Promise<void> => {
    if (progress.active || libraryBusy) return
    setLibraryError(null)
    setLibraryBusy(true)
    try {
      await removeDirectory(id)
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : String(error))
    } finally {
      setLibraryBusy(false)
    }
  }

  const applyExcludedDirectories = async (next: string[]): Promise<void> => {
    if (progress.active || libraryBusy) return
    setLibraryError(null)
    setLibraryBusy(true)
    try {
      await updateConfig({ library: { excludeDirectories: next } })
      if (directories.length > 0) await startScan()
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : String(error))
    } finally {
      setLibraryBusy(false)
    }
  }

  const handleAddExcludedDirectory = async (): Promise<void> => {
    if (progress.active || libraryBusy) return
    try {
      const paths = await window.biu.dialogs.selectMusicFolders()
      if (paths.length === 0) return
      const next = Array.from(new Set([...config.library.excludeDirectories, ...paths]))
      await applyExcludedDirectories(next)
    } catch (error) {
      setLibraryError(error instanceof Error ? error.message : String(error))
    }
  }

  const handleRemoveExcludedDirectory = async (path: string): Promise<void> => {
    await applyExcludedDirectories(
      config.library.excludeDirectories.filter((entry) => entry !== path)
    )
  }

  useEffect(() => {
    if (!settingsOpen) return
    let active = true
    void refreshDevices()
      .then(() => {
        if (active) setAudioError(null)
      })
      .catch((error: unknown) => {
        if (active) setAudioError(error instanceof Error ? error.message : String(error))
      })
    return () => {
      active = false
    }
  }, [settingsOpen, refreshDevices])

  const handleRefreshDevices = async (): Promise<void> => {
    setAudioError(null)
    try {
      await refreshDevices()
    } catch (error) {
      setAudioError(error instanceof Error ? error.message : String(error))
    }
  }

  const handleSelectDevice = async (value: string): Promise<void> => {
    setAudioError(null)
    try {
      await selectDevice(value === '' ? null : value)
    } catch (error) {
      setAudioError(error instanceof Error ? error.message : String(error))
    }
  }

  const reportPlaybackError = (error: unknown): void => {
    setPlaybackError(error instanceof Error ? error.message : String(error))
  }

  const handleModeChange = (value: string): void => {
    const next = PLAYBACK_MODE_OPTIONS.find((option) => option.value === value)
    if (!next) return
    setPlaybackError(null)
    void setPlaybackMode(next.value).catch(reportPlaybackError)
  }

  const handleExportDiagnostics = async (): Promise<void> => {
    if (diagnosticsBusy) return
    setDiagnosticsBusy(true)
    setDiagnosticsError(null)
    try {
      const result = await window.biu.app.exportDiagnostics({
        redactPaths: redactDiagnostics
      })
      setDiagnosticsResult(result)
    } catch (error) {
      setDiagnosticsError(error instanceof Error ? error.message : String(error))
    } finally {
      setDiagnosticsBusy(false)
    }
  }

  const handleResetDefaults = async (): Promise<void> => {
    setPlaybackError(null)
    const resetConfig: AppConfig = {
      ...DEFAULT_CONFIG,
      layout: { ...DEFAULT_CONFIG.layout, libraryView: config.layout.libraryView },
      window: {
        ...DEFAULT_CONFIG.window,
        width: config.window.width,
        height: config.window.height,
        x: config.window.x,
        y: config.window.y
      }
    }
    await updateConfig(resetConfig)
    await setPlaybackMode(DEFAULT_CONFIG.playback.mode)
    await setPlaybackVolume(DEFAULT_CONFIG.playback.volume)
    await setPlaybackMuted(DEFAULT_CONFIG.playback.muted)
    await selectDevice(DEFAULT_CONFIG.playback.outputDeviceId)
    await refreshDevices()
  }

  const savedOutputId = config.playback.outputDeviceId
  const savedOutputAvailable =
    savedOutputId !== null &&
    devices?.devices.some((device) => device.id === savedOutputId) === true
  const outputValue = savedOutputAvailable && savedOutputId !== null ? savedOutputId : ''
  const deviceNotice =
    deviceEvent?.reason === 'device-lost'
      ? t('settings.outputLost', {
          deviceName: deviceEvent.deviceName ?? t('settings.outputDefault')
        })
      : deviceEvent?.reason === 'fallback'
        ? t('settings.outputFallback', {
            deviceName: deviceEvent.deviceName ?? t('settings.outputDefault')
          })
        : null

  const formatScanTime = (value: number | null): string => {
    if (!value) return t('settings.libraryNeverScanned')
    return new Intl.DateTimeFormat(language, {
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(new Date(value))
  }

  return (
    <>
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent
          closeLabel={t('settings.close')}
          className="flex h-[min(680px,88vh)] w-[min(800px,calc(100vw-40px))] flex-col overflow-hidden p-0"
          data-testid="settings-dialog"
        >
          <div className="shrink-0 px-7 pb-5 pt-7">
            <div className="pr-10">
              <p className="text-[9px] uppercase tracking-[0.34em] text-muted">
                {t('settings.subtitle')}
              </p>
              <DialogTitle className="mt-2 text-[30px]">{t('settings.title')}</DialogTitle>
              <DialogDescription className="mt-2">{t('settings.sectionHint')}</DialogDescription>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 border-t border-line/80">
            <nav
              role="tablist"
              aria-orientation="vertical"
              aria-label={t('settings.categories')}
              className="flex w-[164px] shrink-0 flex-col gap-1 overflow-y-auto border-r border-line/80 bg-surface/20 p-3"
            >
              {SETTINGS_SECTIONS.map((section) => {
                const Icon = section.icon
                const selected = activeSection === section.id
                return (
                  <button
                    key={section.id}
                    type="button"
                    role="tab"
                    id={`settings-tab-${section.id}`}
                    aria-selected={selected}
                    aria-controls={`settings-panel-${section.id}`}
                    data-testid={`settings-nav-${section.id}`}
                    onClick={() => setActiveSection(section.id)}
                    className={cn(
                      'flex items-center gap-2 rounded-[3px] px-2.5 py-2 text-left text-[11px] transition-colors',
                      selected
                        ? 'bg-accent/10 text-accent'
                        : 'text-muted hover:bg-hover/60 hover:text-ink'
                    )}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{t(section.labelKey)}</span>
                  </button>
                )
              })}
            </nav>

            <div
              key={activeSection}
              id={`settings-panel-${activeSection}`}
              role="tabpanel"
              aria-labelledby={`settings-tab-${activeSection}`}
              data-testid={`settings-panel-${activeSection}`}
              className="min-h-0 flex-1 overflow-y-auto px-6 py-5"
            >
              {activeSection === 'general' ? (
                <>
                  <SectionLabel
                    icon={Languages}
                    badge={<EffectBadge kind="immediate" testId="settings-effect-language" />}
                  >
                    {t('settings.language')}
                  </SectionLabel>
                  <div className="inline-flex rounded-[4px] border border-line bg-surface/40 p-1">
                    {LANGUAGE_OPTIONS.map((option) => {
                      const selected = config.language === option.value
                      return (
                        <button
                          key={option.value}
                          type="button"
                          aria-pressed={selected}
                          data-testid={`settings-language-${option.value}`}
                          onClick={() => patch({ language: option.value })}
                          className={cn(
                            'rounded-[2px] px-3 py-1.5 text-[12px] transition-colors',
                            selected
                              ? 'bg-accent text-accent-foreground'
                              : 'text-muted hover:text-ink'
                          )}
                        >
                          {t(option.labelKey)}
                        </button>
                      )
                    })}
                  </div>

                  <div className="mt-7">
                    <SectionLabel
                      icon={Monitor}
                      badge={<EffectBadge kind="immediate" testId="settings-effect-window" />}
                    >
                      {t('settings.window')}
                    </SectionLabel>
                    <div className="divide-y divide-line/60">
                      <SettingRow label={t('settings.alwaysOnTop')}>
                        <div className="flex justify-end">
                          <Switch
                            checked={config.window.alwaysOnTop}
                            aria-label={t('settings.alwaysOnTop')}
                            data-testid="settings-always-on-top"
                            onCheckedChange={(checked) =>
                              patch({ window: { alwaysOnTop: checked } })
                            }
                          />
                        </div>
                      </SettingRow>
                      <SettingRow
                        label={t('settings.closeToTray')}
                        hint={t('settings.closeToTrayHint')}
                      >
                        <div className="flex justify-end">
                          <Switch
                            checked={config.window.closeToTray}
                            aria-label={t('settings.closeToTray')}
                            data-testid="settings-close-to-tray"
                            onCheckedChange={(checked) =>
                              patch({ window: { closeToTray: checked } })
                            }
                          />
                        </div>
                      </SettingRow>
                    </div>
                  </div>
                </>
              ) : null}

              {activeSection === 'playback' ? (
                <>
                  <SectionLabel
                    icon={ListMusic}
                    badge={<EffectBadge kind="immediate" testId="settings-effect-playback" />}
                  >
                    {t('settings.categoryPlayback')}
                  </SectionLabel>
                  <div className="divide-y divide-line/60">
                    <SettingRow label={t('settings.playbackMode')}>
                      <select
                        value={playbackMode}
                        aria-label={t('settings.playbackMode')}
                        onChange={(event) => handleModeChange(event.target.value)}
                        data-testid="settings-playback-mode"
                        className="h-8 w-full rounded-[3px] border border-line bg-surface/40 px-2 text-[11px] text-ink outline-none transition-colors focus:border-accent/50"
                      >
                        {PLAYBACK_MODE_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {t(option.labelKey)}
                          </option>
                        ))}
                      </select>
                    </SettingRow>
                    <SettingRow label={t('settings.volume')}>
                      <RangeSetting
                        key={`volume-${playbackVolume}`}
                        label={t('settings.volume')}
                        value={playbackVolume}
                        min={0}
                        max={1}
                        step={0.01}
                        testId="settings-playback-volume"
                        format={(value) => `${Math.round(value * 100)}%`}
                        onCommit={(value) => {
                          setPlaybackError(null)
                          void setPlaybackVolume(value).catch(reportPlaybackError)
                        }}
                      />
                    </SettingRow>
                    <SettingRow label={t('settings.muted')}>
                      <div className="flex justify-end">
                        <Switch
                          checked={playbackMuted}
                          aria-label={t('settings.muted')}
                          data-testid="settings-playback-muted"
                          onCheckedChange={(checked) => {
                            setPlaybackError(null)
                            void setPlaybackMuted(checked).catch(reportPlaybackError)
                          }}
                        />
                      </div>
                    </SettingRow>
                  </div>
                  {playbackError ? (
                    <p className="mt-3 rounded-[3px] border border-accent/30 bg-accent/5 px-3 py-2 text-[11px] leading-5 text-accent">
                      {playbackError}
                    </p>
                  ) : null}
                </>
              ) : null}

              {activeSection === 'audio' ? (
                <>
                  <SectionLabel
                    icon={Volume2}
                    badge={<EffectBadge kind="immediate" testId="settings-effect-audio" />}
                  >
                    {t('settings.audioOutput')}
                  </SectionLabel>
                  <p className="text-[11px] leading-5 text-muted">
                    {t('settings.audioOutputHint')}
                  </p>
                  <div className="mt-3 flex items-center gap-2">
                    <label className="sr-only" htmlFor="settings-output-device">
                      {t('settings.audioOutput')}
                    </label>
                    <select
                      id="settings-output-device"
                      value={outputValue}
                      onChange={(event) => void handleSelectDevice(event.target.value)}
                      disabled={devices === null}
                      data-testid="settings-output-device"
                      className="h-8 min-w-0 flex-1 rounded-[3px] border border-line bg-surface/40 px-2.5 text-[11px] text-ink outline-none transition-colors focus:border-accent/50 disabled:cursor-wait disabled:opacity-60"
                    >
                      <option value="">{t('settings.outputDefault')}</option>
                      {devices?.devices.map((device) => (
                        <option key={device.id} value={device.id}>
                          {device.name}
                        </option>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void handleRefreshDevices()}
                      data-testid="settings-output-refresh"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      {t('settings.outputRefresh')}
                    </Button>
                  </div>
                  {devices === null ? (
                    <p className="mt-2 text-[10px] text-muted">{t('settings.outputLoading')}</p>
                  ) : null}
                  {audioError ? (
                    <p className="mt-3 rounded-[3px] border border-accent/30 bg-accent/5 px-3 py-2 text-[11px] leading-5 text-accent">
                      {t('settings.outputError')}
                      <span className="block text-[10px] opacity-80">{audioError}</span>
                    </p>
                  ) : null}
                  {deviceNotice ? (
                    <p
                      className="mt-3 rounded-[3px] border border-accent/30 bg-accent/5 px-3 py-2 text-[11px] leading-5 text-accent"
                      data-testid="settings-output-notice"
                    >
                      {deviceNotice}
                    </p>
                  ) : null}
                </>
              ) : null}

              {activeSection === 'lyrics' ? (
                <>
                  <SectionLabel
                    icon={FileText}
                    badge={<EffectBadge kind="immediate" testId="settings-effect-lyrics" />}
                  >
                    {t('settings.categoryLyrics')}
                  </SectionLabel>
                  <div className="divide-y divide-line/60">
                    <SettingRow label={t('settings.showLyrics')}>
                      <div className="flex justify-end">
                        <Switch
                          checked={config.layout.showLyrics}
                          aria-label={t('settings.showLyrics')}
                          data-testid="settings-lyrics-toggle"
                          onCheckedChange={(checked) => patch({ layout: { showLyrics: checked } })}
                        />
                      </div>
                    </SettingRow>
                    <SettingRow label={t('settings.lyricsWidth')}>
                      <RangeSetting
                        key={`lyrics-${config.layout.lyricsWidth}`}
                        label={t('settings.lyricsWidth')}
                        value={config.layout.lyricsWidth}
                        min={260}
                        max={520}
                        step={2}
                        testId="settings-lyrics-width"
                        format={(value) => `${value}px`}
                        onCommit={(value) => patch({ layout: { lyricsWidth: value } })}
                      />
                    </SettingRow>
                    <SettingRow
                      label={t('settings.lyricsSync')}
                      hint={t('settings.lyricsSyncHint')}
                    >
                      <div className="flex justify-end">
                        <Switch
                          checked={config.lyrics.syncEnabled}
                          aria-label={t('settings.lyricsSync')}
                          data-testid="settings-lyrics-sync"
                          onCheckedChange={(checked) => patch({ lyrics: { syncEnabled: checked } })}
                        />
                      </div>
                    </SettingRow>
                  </div>
                </>
              ) : null}

              {activeSection === 'interface' ? (
                <>
                  <SectionLabel
                    icon={Palette}
                    badge={<EffectBadge kind="immediate" testId="settings-effect-theme" />}
                  >
                    {t('settings.appearance')}
                  </SectionLabel>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {THEME_OPTIONS.map((option) => {
                      const Icon = option.icon
                      const selected = config.theme === option.value
                      return (
                        <button
                          key={option.value}
                          type="button"
                          aria-pressed={selected}
                          data-testid={`settings-theme-${option.value}`}
                          onClick={() => patch({ theme: option.value })}
                          className={cn(
                            'group flex items-start gap-3 rounded-[4px] border p-3 text-left transition-colors',
                            selected
                              ? 'border-accent/60 bg-accent/5'
                              : 'border-line bg-surface/40 hover:border-accent/35 hover:bg-hover/60'
                          )}
                        >
                          <span
                            className="mt-0.5 h-10 w-10 shrink-0 rounded-[3px] border border-line shadow-inner"
                            style={{ background: option.swatch }}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                              <Icon className="h-3.5 w-3.5 text-muted" />
                              {t(option.labelKey)}
                              {selected ? (
                                <Check className="ml-auto h-3.5 w-3.5 text-accent" />
                              ) : null}
                            </span>
                            <span className="mt-1 block text-[11px] leading-5 text-muted">
                              {t(option.hintKey)}
                            </span>
                          </span>
                        </button>
                      )
                    })}
                  </div>

                  <div className="mt-7">
                    <SectionLabel
                      icon={Monitor}
                      badge={<EffectBadge kind="immediate" testId="settings-effect-interface" />}
                    >
                      {t('settings.layout')}
                    </SectionLabel>
                    <div className="divide-y divide-line/60">
                      <SettingRow label={t('settings.showSidebar')}>
                        <div className="flex justify-end">
                          <Switch
                            checked={config.layout.showSidebar}
                            aria-label={t('settings.showSidebar')}
                            data-testid="settings-sidebar-toggle"
                            onCheckedChange={(checked) =>
                              patch({ layout: { showSidebar: checked } })
                            }
                          />
                        </div>
                      </SettingRow>
                      <SettingRow label={t('settings.sidebarWidth')}>
                        <RangeSetting
                          key={`sidebar-${config.layout.sidebarWidth}`}
                          label={t('settings.sidebarWidth')}
                          value={config.layout.sidebarWidth}
                          min={200}
                          max={460}
                          step={2}
                          testId="settings-sidebar-width"
                          format={(value) => `${value}px`}
                          onCommit={(value) => patch({ layout: { sidebarWidth: value } })}
                        />
                      </SettingRow>
                      <SettingRow label={t('settings.opacity')}>
                        <RangeSetting
                          key={`opacity-${config.window.opacity}`}
                          label={t('settings.opacity')}
                          value={config.window.opacity}
                          min={0.35}
                          max={1}
                          step={0.01}
                          testId="settings-opacity"
                          format={(value) => `${Math.round(value * 100)}%`}
                          onCommit={(value) => patch({ window: { opacity: value } })}
                        />
                      </SettingRow>
                    </div>
                  </div>
                </>
              ) : null}

              {activeSection === 'library' ? (
                <>
                  <SectionLabel
                    icon={HardDrive}
                    badge={<EffectBadge kind="immediate" testId="settings-effect-library" />}
                  >
                    {t('settings.library')}
                  </SectionLabel>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-[12px] text-ink">
                        {t('settings.librarySummary', {
                          tracks: summary.tracks,
                          directories: directories.length
                        })}
                      </p>
                      <p className="mt-1 text-[10px] leading-5 text-muted">
                        {progress.phase === 'scanning'
                          ? t('library.scanScanning')
                          : progress.phase === 'paused'
                            ? t('library.scanPaused')
                            : t('settings.libraryHint')}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleAddFolder()}
                        disabled={progress.active || libraryBusy}
                        data-testid="settings-add-folder"
                      >
                        {libraryBusy ? (
                          <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <FolderPlus className="h-3.5 w-3.5" />
                        )}
                        {t('settings.libraryAdd')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          void startScan().catch((error: unknown) =>
                            setLibraryError(error instanceof Error ? error.message : String(error))
                          )
                        }}
                        disabled={progress.active || directories.length === 0}
                        data-testid="settings-rescan"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        {t('settings.libraryRescan')}
                      </Button>
                    </div>
                  </div>

                  <div className="mt-2 divide-y divide-line/60">
                    <SettingRow
                      label={t('settings.libraryExcludeHidden')}
                      hint={t('settings.libraryExcludeHiddenHint')}
                    >
                      <div className="flex justify-end">
                        <Switch
                          checked={config.library.excludeHidden}
                          aria-label={t('settings.libraryExcludeHidden')}
                          data-testid="settings-exclude-hidden"
                          onCheckedChange={(checked) =>
                            patch({ library: { excludeHidden: checked } })
                          }
                        />
                      </div>
                    </SettingRow>
                  </div>

                  <div
                    className="mt-3 rounded-[3px] border border-line/80 bg-surface/30 p-3"
                    data-testid="settings-excluded-directories"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-[12px] text-ink">
                          {t('settings.libraryExcludeDirectories')}
                        </p>
                        <p className="mt-1 text-[10px] leading-5 text-muted">
                          {t('settings.libraryExcludeDirectoriesHint')}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleAddExcludedDirectory()}
                        disabled={progress.active || libraryBusy}
                        data-testid="settings-add-excluded-directory"
                      >
                        <FolderPlus className="h-3.5 w-3.5" />
                        {t('settings.libraryExcludeAdd')}
                      </Button>
                    </div>

                    {config.library.excludeDirectories.length === 0 ? (
                      <p className="mt-3 text-[10px] leading-5 text-muted">
                        {t('settings.libraryExcludeEmpty')}
                      </p>
                    ) : (
                      <ul className="mt-3 space-y-2" data-testid="settings-excluded-list">
                        {config.library.excludeDirectories.map((path) => (
                          <li
                            key={path}
                            className="flex items-center gap-3 rounded-[3px] border border-line/70 bg-surface/40 px-2.5 py-2"
                          >
                            <span
                              className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink"
                              title={path}
                            >
                              {path}
                            </span>
                            <button
                              type="button"
                              className="rounded-[2px] p-1 text-muted transition-colors hover:bg-accent/10 hover:text-accent disabled:opacity-40"
                              aria-label={t('settings.libraryExcludeRemove')}
                              title={t('settings.libraryExcludeRemove')}
                              onClick={() => void handleRemoveExcludedDirectory(path)}
                              disabled={progress.active || libraryBusy}
                              data-testid="settings-remove-excluded"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {libraryError ? (
                    <p className="mt-3 rounded-[3px] border border-accent/30 bg-accent/5 px-3 py-2 text-[11px] leading-5 text-accent">
                      {libraryError}
                    </p>
                  ) : null}

                  {directories.length === 0 ? (
                    <p className="mt-4 rounded-[3px] border border-dashed border-line px-3 py-4 text-center text-[11px] text-muted">
                      {t('settings.libraryEmpty')}
                    </p>
                  ) : (
                    <ul className="mt-3 space-y-2" data-testid="settings-directories">
                      {directories.map((directory) => (
                        <li
                          key={directory.id}
                          className="flex items-center gap-3 rounded-[3px] border border-line/80 bg-surface/35 px-3 py-2.5"
                        >
                          <HardDrive className="h-3.5 w-3.5 shrink-0 text-muted" />
                          <div className="min-w-0 flex-1">
                            <p
                              className="truncate font-mono text-[11px] text-ink"
                              title={directory.path}
                            >
                              {directory.path}
                            </p>
                            <p className="mt-0.5 text-[10px] text-muted">
                              {t('settings.libraryDirectoryMeta', {
                                tracks: directory.trackCount,
                                time: formatScanTime(directory.lastScannedAt)
                              })}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleRemoveDirectory(directory.id)}
                            disabled={progress.active || libraryBusy}
                            aria-label={t('settings.libraryRemove')}
                            title={t('settings.libraryRemoveTitle')}
                            className="grid h-7 w-7 shrink-0 place-items-center rounded-[3px] text-muted transition-colors hover:bg-hover hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
                            data-testid={`settings-remove-directory-${directory.id}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              ) : null}

              {activeSection === 'data' ? (
                <>
                  <SectionLabel icon={Database}>{t('settings.categoryData')}</SectionLabel>
                  <div className="py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-[13px] text-ink">{t('settings.dataDirectory')}</p>
                      <EffectBadge kind="restart" testId="settings-effect-data-directory" />
                    </div>
                    <p className="mt-1 text-[11px] leading-5 text-muted">
                      {t('settings.dataDirectoryHint')}
                    </p>
                    <p className="mt-2 break-all rounded-[3px] border border-line/80 bg-surface/35 px-3 py-2 font-mono text-[10px] leading-5 text-ink">
                      {appInfo?.userDataPath ?? '—'}
                    </p>
                  </div>

                  <div className="mt-4 border-t border-line/60 pt-4">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="text-[13px] text-ink">{t('settings.diagnostics')}</p>
                        <p className="mt-1 text-[11px] leading-5 text-muted">
                          {t('settings.diagnosticsHint')}
                        </p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void handleExportDiagnostics()}
                        disabled={diagnosticsBusy}
                        data-testid="settings-export-diagnostics"
                      >
                        {diagnosticsBusy ? (
                          <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Download className="h-3.5 w-3.5" />
                        )}
                        {diagnosticsBusy
                          ? t('settings.diagnosticsExporting')
                          : t('settings.diagnosticsExport')}
                      </Button>
                    </div>
                    <SettingRow
                      label={t('settings.diagnosticsRedact')}
                      hint={t('settings.diagnosticsRedactHint')}
                    >
                      <div className="flex justify-end">
                        <Switch
                          checked={redactDiagnostics}
                          aria-label={t('settings.diagnosticsRedact')}
                          data-testid="settings-diagnostics-redact"
                          onCheckedChange={setRedactDiagnostics}
                        />
                      </div>
                    </SettingRow>
                    {diagnosticsResult ? (
                      <p
                        className="mt-1 break-all rounded-[3px] border border-line/80 bg-surface/35 px-3 py-2 font-mono text-[10px] leading-5 text-ink"
                        data-testid="settings-diagnostics-path"
                      >
                        {t('settings.diagnosticsExported', {
                          files: diagnosticsResult.files,
                          path: diagnosticsResult.path
                        })}
                      </p>
                    ) : null}
                    {diagnosticsError ? (
                      <p
                        className="mt-3 rounded-[3px] border border-accent/30 bg-accent/5 px-3 py-2 text-[11px] leading-5 text-accent"
                        data-testid="settings-diagnostics-error"
                      >
                        {t('settings.diagnosticsError')}
                        <span className="block text-[10px] opacity-80">{diagnosticsError}</span>
                      </p>
                    ) : null}
                  </div>

                  <div className="mt-4 border-t border-line/60 pt-4">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="text-[13px] text-ink">{t('settings.resetTitle')}</p>
                        <p className="mt-1 text-[11px] leading-5 text-muted">
                          {t('settings.resetDescription')}
                        </p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setResetOpen(true)}
                        data-testid="settings-reset"
                      >
                        {t('settings.reset')}
                      </Button>
                    </div>
                  </div>
                </>
              ) : null}

              {activeSection === 'about' ? (
                <>
                  <SectionLabel icon={Info}>{t('settings.about')}</SectionLabel>
                  <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-[12px]">
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">{t('settings.version')}</dt>
                      <dd className="font-mono text-ink" data-testid="settings-version">
                        {appInfo?.version ?? '—'}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">{t('settings.platform')}</dt>
                      <dd className="font-mono text-ink">
                        {appInfo ? `${appInfo.platform} · ${appInfo.arch}` : '—'}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">{t('settings.electron')}</dt>
                      <dd className="font-mono text-ink">{appInfo?.electron ?? '—'}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">{t('settings.chrome')}</dt>
                      <dd className="font-mono text-ink">{appInfo?.chrome ?? '—'}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">{t('settings.node')}</dt>
                      <dd className="font-mono text-ink">{appInfo?.node ?? '—'}</dd>
                    </div>
                  </dl>

                  <div className="mt-5 border-t border-line/60 pt-4">
                    <p className="text-[12px] text-ink">{t('settings.licenses')}</p>
                    <p className="mt-1 text-[10px] leading-5 text-muted">
                      {t('settings.licensesHint')}
                    </p>
                    <ul
                      className="mt-2 grid gap-x-5 gap-y-1.5 sm:grid-cols-2"
                      data-testid="settings-licenses"
                    >
                      {OPEN_SOURCE_LICENSES.map((entry) => (
                        <li
                          key={entry.name}
                          className="flex items-baseline justify-between gap-3 text-[11px]"
                        >
                          <span className="truncate text-ink/90">{entry.name}</span>
                          <span className="shrink-0 font-mono text-[9px] text-muted">
                            {entry.license}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-5 border-t border-line/60 pt-4">
                    <p className="text-[12px] text-ink" data-testid="settings-acknowledgements">
                      {t('settings.acknowledgements')}
                    </p>
                    <p
                      className="mt-1 text-[11px] leading-5 text-muted"
                      data-testid="settings-acknowledgements-text"
                    >
                      {t('settings.acknowledgementsText')}
                    </p>
                  </div>

                  <p className="mt-4 text-[11px] tracking-[0.04em] text-muted/80">
                    {t('settings.privacy')}
                  </p>
                </>
              ) : null}
            </div>
          </div>

          <div className="flex shrink-0 items-center justify-between gap-4 border-t border-line/80 px-7 py-4">
            <p className="max-w-[480px] text-[10px] leading-5 text-muted/70">
              {t('settings.note')}
            </p>
            <DialogClose asChild>
              <Button size="sm" data-testid="settings-done">
                {t('common.done')}
              </Button>
            </DialogClose>
          </div>
        </DialogContent>
      </Dialog>

      {resetOpen ? (
        <ConfirmDialog
          title={t('settings.resetTitle')}
          description={t('settings.resetDescription')}
          confirmLabel={t('settings.resetConfirm')}
          cancelLabel={t('common.cancel')}
          onOpenChange={setResetOpen}
          onConfirm={handleResetDefaults}
        />
      ) : null}
    </>
  )
}
