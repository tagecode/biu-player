import { useEffect } from 'react'
import { X } from 'lucide-react'
import { useI18n } from '@renderer/lib/i18n'
import { useNoticeStore } from '@renderer/store/notice-store'

const DISMISS_MS = 6000

export default function NoticeToast(): React.JSX.Element | null {
  const { t } = useI18n()
  const message = useNoticeStore((state) => state.message)
  const id = useNoticeStore((state) => state.id)
  const clearNotice = useNoticeStore((state) => state.clearNotice)

  useEffect(() => {
    if (message === null) return
    const timer = window.setTimeout(() => clearNotice(), DISMISS_MS)
    return () => window.clearTimeout(timer)
  }, [clearNotice, id, message])

  if (message === null) return null

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex justify-center px-4"
      role="status"
      aria-live="polite"
    >
      <div
        className="pointer-events-auto flex max-w-[min(560px,calc(100vw-2rem))] items-start gap-3 rounded-[4px] border border-line bg-surface/95 px-4 py-3 text-[12px] leading-5 text-ink shadow-[0_18px_50px_-18px_rgba(0,0,0,0.5)] backdrop-blur"
        data-testid="notice"
      >
        <p className="min-w-0 flex-1 whitespace-pre-wrap break-words">{message}</p>
        <button
          type="button"
          onClick={clearNotice}
          aria-label={t('common.close')}
          title={t('common.close')}
          className="grid h-5 w-5 shrink-0 place-items-center rounded-[3px] text-muted transition-colors hover:bg-hover hover:text-ink"
          data-testid="notice-dismiss"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </div>
  )
}
