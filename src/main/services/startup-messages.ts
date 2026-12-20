import type { Language } from '@shared/types'

export type StartupErrorKind = 'paths' | 'bootstrap'

export interface StartupMessage {
  title: string
  message: string
}

const MESSAGES: Record<Language, Record<StartupErrorKind, StartupMessage>> = {
  'zh-CN': {
    paths: {
      title: '启动失败',
      message: '无法初始化应用数据目录，请检查数据目录是否可写。'
    },
    bootstrap: {
      title: '启动失败',
      message: '应用初始化失败，请检查数据目录是否可写。详细信息已写入日志。'
    }
  },
  'zh-TW': {
    paths: {
      title: '啟動失敗',
      message: '無法初始化應用資料目錄，請檢查資料目錄是否可寫入。'
    },
    bootstrap: {
      title: '啟動失敗',
      message: '應用初始化失敗，請檢查資料目錄是否可寫入。詳細資訊已寫入日誌。'
    }
  },
  'en-US': {
    paths: {
      title: 'Could not start',
      message: 'The app data folder could not be initialized. Check that it is writable.'
    },
    bootstrap: {
      title: 'Could not start',
      message:
        'The app could not initialize. Check that the data folder is writable. Details are in the log.'
    }
  }
}

/** Best-effort UI language before user preferences have been loaded. */
export function resolveStartupLanguage(locale: string): Language {
  const value = locale.toLowerCase()
  if (
    value.startsWith('zh-tw') ||
    value.startsWith('zh-hk') ||
    value.startsWith('zh-mo') ||
    value.includes('hant')
  ) {
    return 'zh-TW'
  }
  if (value.startsWith('zh')) return 'zh-CN'
  return 'en-US'
}

export function startupErrorMessage(kind: StartupErrorKind, language: Language): StartupMessage {
  return MESSAGES[language][kind]
}
