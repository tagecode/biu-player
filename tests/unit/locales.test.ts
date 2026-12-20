import { describe, expect, it } from 'vitest'
import { translate } from '../../src/renderer/src/lib/i18n'
import { enUS } from '../../src/renderer/src/locales/en-US'
import { zhCN } from '../../src/renderer/src/locales/zh-CN'
import { zhTW } from '../../src/renderer/src/locales/zh-TW'

const dictionaries: Record<string, Record<string, string>> = {
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  'en-US': enUS
}

const sourceKeys = Object.keys(zhCN).sort()

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()
}

describe('translations', () => {
  it('uses the same key set in every language', () => {
    for (const [locale, dictionary] of Object.entries(dictionaries)) {
      expect(Object.keys(dictionary).sort(), locale).toEqual(sourceKeys)
    }
  })

  it('has no empty strings and preserves interpolation placeholders', () => {
    for (const key of sourceKeys) {
      const sourceValue = zhCN[key as keyof typeof zhCN]

      for (const [locale, dictionary] of Object.entries(dictionaries)) {
        expect(dictionary[key].trim(), `${locale}:${key}`).not.toBe('')
        expect(placeholders(dictionary[key]), `${locale}:${key}`).toEqual(placeholders(sourceValue))
      }
    }
  })

  it('falls back across shipped dictionaries before returning the raw key', () => {
    const english = enUS as unknown as Record<string, string>
    const chinese = zhCN as unknown as Record<string, string>
    const originalEnglish = english['app.name']
    const originalChinese = chinese['app.name']

    try {
      delete english['app.name']
      expect(translate('en-US', 'app.name')).toBe(originalChinese)
      delete chinese['app.name']
      expect(translate('en-US', 'app.name')).toBe('app.name')
    } finally {
      english['app.name'] = originalEnglish
      chinese['app.name'] = originalChinese
    }
  })
})
