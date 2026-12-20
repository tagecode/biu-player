import { create } from 'zustand'

interface NoticeState {
  id: number
  message: string | null
  setNotice: (message: string) => void
  clearNotice: () => void
}

let nextId = 1

export const useNoticeStore = create<NoticeState>((set) => ({
  id: 0,
  message: null,
  setNotice: (message) => set({ message, id: nextId++ }),
  clearNotice: () => set({ message: null })
}))
