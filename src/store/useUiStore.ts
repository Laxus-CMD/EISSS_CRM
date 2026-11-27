import { create } from 'zustand'

export interface Toast {
  message: string
  undo?: () => void
}

/** Screen state that is never saved: the Appearance window and the toast. */
interface UiState {
  appearanceOpen: boolean
  openAppearance: () => void
  closeAppearance: () => void
  toast: Toast | null
  showToast: (toast: Toast) => void
  hideToast: () => void
}

export const useUiStore = create<UiState>()((set) => ({
  appearanceOpen: false,
  openAppearance: () => set({ appearanceOpen: true }),
  closeAppearance: () => set({ appearanceOpen: false }),
  toast: null,
  showToast: (toast) => set({ toast }),
  hideToast: () => set({ toast: null }),
}))
