import { useMemo } from 'react'
import type { Language } from '@shared/types'
import { useAppStore } from '@renderer/store/app-store'
import { zhCN } from '@renderer/locales/zh-CN'
import { zhTW } from '@renderer/locales/zh-TW'
import { enUS } from '@renderer/locales/en-US'

export type TranslationKey = keyof typeof zhCN

export type TranslateParams = Record<string, string | number>

export type Translator = (key: TranslationKey, params?: TranslateParams) => string

const DICTIONARIES: Record<Language, Record<TranslationKey, string>> = {
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  'en-US': enUS
}

function interpolate(template: string, params?: TranslateParams): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}

export function translate(
  language: Language,
  key: TranslationKey,
  params?: TranslateParams
): string {
  const dictionary = DICTIONARIES[language] ?? DICTIONARIES['zh-CN']
  return interpolate(dictionary[key] ?? key, params)
}

export function useI18n(): { t: Translator; language: Language } {
  const language = useAppStore((state) => state.config.language)

  const t = useMemo<Translator>(() => (key, params) => translate(language, key, params), [language])

  return { t, language }
}
