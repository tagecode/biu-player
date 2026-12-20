import { useState, type FormEvent } from 'react'
import { useI18n, type TranslationKey } from '@renderer/lib/i18n'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'

export type PlaylistNameDialogMode = 'create' | 'rename' | 'duplicate'

interface PlaylistNameDialogProps {
  mode: PlaylistNameDialogMode
  initialValue?: string
  onOpenChange: (open: boolean) => void
  onSubmit: (name: string) => Promise<void>
}

const TITLE_KEYS: Record<PlaylistNameDialogMode, TranslationKey> = {
  create: 'playlist.nameDialog.createTitle',
  rename: 'playlist.nameDialog.renameTitle',
  duplicate: 'playlist.nameDialog.duplicateTitle'
}

const DESCRIPTION_KEYS: Record<PlaylistNameDialogMode, TranslationKey> = {
  create: 'playlist.nameDialog.createDescription',
  rename: 'playlist.nameDialog.renameDescription',
  duplicate: 'playlist.nameDialog.duplicateDescription'
}

const CONFIRM_KEYS: Record<PlaylistNameDialogMode, TranslationKey> = {
  create: 'playlist.nameDialog.create',
  rename: 'playlist.nameDialog.rename',
  duplicate: 'playlist.nameDialog.duplicate'
}

export default function PlaylistNameDialog({
  mode,
  initialValue = '',
  onOpenChange,
  onSubmit
}: PlaylistNameDialogProps): React.JSX.Element {
  const { t } = useI18n()
  const [name, setName] = useState(initialValue)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    const value = name.trim()
    if (!value) {
      setError(t('playlist.nameDialog.nameRequired'))
      return
    }
    if (value.length > 120) {
      setError(t('playlist.nameDialog.nameTooLong'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      await onSubmit(value)
      onOpenChange(false)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : t('playlist.nameDialog.error'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onOpenChange(false)
      }}
    >
      <DialogContent
        closeLabel={t('common.close')}
        className="w-[min(440px,calc(100vw-32px))] p-6"
        data-testid="playlist-name-dialog"
      >
        <form onSubmit={(event) => void handleSubmit(event)} className="space-y-5">
          <div>
            <DialogTitle>{t(TITLE_KEYS[mode])}</DialogTitle>
            <DialogDescription className="mt-2">{t(DESCRIPTION_KEYS[mode])}</DialogDescription>
          </div>

          <label className="block">
            <span className="mb-1.5 block text-[11px] tracking-[0.08em] text-muted">
              {t('playlist.nameDialog.nameLabel')}
            </span>
            <Input
              autoFocus
              value={name}
              maxLength={120}
              onChange={(event) => {
                setName(event.target.value)
                if (error) setError(null)
              }}
              placeholder={t('playlist.nameDialog.namePlaceholder')}
              data-testid="playlist-name-input"
            />
          </label>

          {error ? (
            <p role="alert" className="text-[11px] text-accent" data-testid="playlist-name-error">
              {error}
            </p>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={busy}
              data-testid="playlist-name-cancel"
            >
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={busy} data-testid="playlist-name-submit">
              {t(CONFIRM_KEYS[mode])}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
