import { Menu, Tray, nativeImage, type MenuItemConstructorOptions } from 'electron'
import log from 'electron-log/main'
import iconPath from '../../../resources/icon.png?asset'
import trayTemplatePath from '../../../resources/trayTemplate.png?asset'
import type { Language } from '@shared/types'
import { APP_DISPLAY_NAME } from './app-paths'
import type { ConfigStore } from './config-store'
import type { PlaybackService } from './playback-service'

interface TrayLabels {
  show: string
  play: string
  pause: string
  previous: string
  next: string
  quit: string
}

const LABELS: Record<Language, TrayLabels> = {
  'zh-CN': {
    show: '显示主窗口',
    play: '播放',
    pause: '暂停',
    previous: '上一首',
    next: '下一首',
    quit: '退出'
  },
  'zh-TW': {
    show: '顯示主視窗',
    play: '播放',
    pause: '暫停',
    previous: '上一首',
    next: '下一首',
    quit: '結束'
  },
  'en-US': {
    show: 'Show window',
    play: 'Play',
    pause: 'Pause',
    previous: 'Previous',
    next: 'Next',
    quit: 'Quit'
  }
}

export interface TrayServiceDeps {
  configStore: ConfigStore
  playback: PlaybackService
  showWindow: () => void
  quit: () => void
}

export class TrayService {
  private tray: Tray | null = null
  private offConfig?: () => void
  private offPlayback?: () => void

  constructor(private readonly deps: TrayServiceDeps) {
    const isMac = process.platform === 'darwin'
    let image = nativeImage.createFromPath(isMac ? trayTemplatePath : iconPath)
    if (!isMac) {
      image = image.resize({ width: 18, height: 18 })
    }
    if (isMac) {
      image.setTemplateImage(true)
    }

    try {
      const tray = new Tray(image)
      tray.setToolTip(APP_DISPLAY_NAME)
      tray.on('click', () => this.deps.showWindow())
      tray.on('double-click', () => this.deps.showWindow())
      this.tray = tray
      this.updateMenu()
      this.offConfig = this.deps.configStore.subscribe(() => this.updateMenu())
      this.offPlayback = this.deps.playback.onStateChanged(() => this.updateMenu())
    } catch (error) {
      log.warn('Failed to create the tray icon', error)
    }
  }

  dispose(): void {
    this.offConfig?.()
    this.offPlayback?.()
    this.offConfig = undefined
    this.offPlayback = undefined
    this.tray?.destroy()
    this.tray = null
  }

  private updateMenu(): void {
    if (!this.tray) return
    const labels = LABELS[this.deps.configStore.get().language]
    const isPlaying = this.deps.playback.getState().status === 'playing'
    const runPlayback = (action: () => Promise<unknown>): void => {
      void action().catch((error: unknown) => {
        log.warn('Tray playback action failed', error)
      })
    }

    const template: MenuItemConstructorOptions[] = [
      { label: labels.show, click: () => this.deps.showWindow() },
      { type: 'separator' },
      {
        label: isPlaying ? labels.pause : labels.play,
        click: () => {
          if (isPlaying) {
            runPlayback(() => this.deps.playback.pause())
          } else {
            runPlayback(() => this.deps.playback.play())
          }
        }
      },
      { label: labels.previous, click: () => runPlayback(() => this.deps.playback.previous()) },
      { label: labels.next, click: () => runPlayback(() => this.deps.playback.next()) },
      { type: 'separator' },
      { label: labels.quit, click: () => this.deps.quit() }
    ]

    this.tray.setContextMenu(Menu.buildFromTemplate(template))
  }
}
