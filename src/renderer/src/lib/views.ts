import type { LibraryView } from '@shared/types'
import type { TranslationKey } from './i18n'

export const LIBRARY_VIEW_LABEL_KEYS: Record<LibraryView, TranslationKey> = {
  songs: 'view.songs',
  albums: 'view.albums',
  artists: 'view.artists',
  'album-artists': 'view.albumArtists',
  genres: 'view.genres',
  years: 'view.years',
  folders: 'view.folders'
}
