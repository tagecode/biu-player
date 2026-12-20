import type { LibraryImportResult } from '@shared/library'
import { translate } from '@renderer/lib/i18n'
import { useAppStore } from '@renderer/store/app-store'
import { useLibraryStore } from '@renderer/store/library-store'
import { useNoticeStore } from '@renderer/store/notice-store'

export async function importPathsWithNotice(paths: string[]): Promise<LibraryImportResult | null> {
  const language = useAppStore.getState().config.language
  try {
    const result = await useLibraryStore.getState().importPaths(paths)
    if (result.added === 0 && (result.duplicates > 0 || result.filesSkipped > 0)) {
      useNoticeStore.getState().setNotice(
        translate(language, 'notice.importNothing', {
          duplicates: result.duplicates,
          skipped: result.filesSkipped
        })
      )
    } else if (result.duplicates > 0 || result.filesSkipped > 0) {
      useNoticeStore.getState().setNotice(
        translate(language, 'notice.importPartial', {
          added: result.added,
          duplicates: result.duplicates,
          skipped: result.filesSkipped
        })
      )
    } else {
      useNoticeStore
        .getState()
        .setNotice(translate(language, 'notice.importDone', { count: result.added }))
    }
    return result
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    useNoticeStore.getState().setNotice(translate(language, 'notice.importFailed', { message }))
    return null
  }
}
