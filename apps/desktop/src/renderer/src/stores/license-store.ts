import { create } from 'zustand'
import type { LicenseStatus } from '@shared/index'

interface LicenseState {
  // License status
  status: LicenseStatus | null
  isLoading: boolean
  error: string | null

  // Modal state
  isSettingsModalOpen: boolean

  // Actions
  checkLicense: () => Promise<void>
  deactivateLicense: () => Promise<{ success: boolean; error?: string }>
  openCustomerPortal: () => Promise<{ success: boolean; error?: string }>

  // Modal actions
  openSettingsModal: () => void
  closeSettingsModal: () => void
}

export const useLicenseStore = create<LicenseState>((set, get) => ({
  // Initial state
  status: null,
  isLoading: false,
  error: null,
  isSettingsModalOpen: false,

  // Actions
  checkLicense: async () => {
    set({ isLoading: true, error: null })

    try {
      const result = await window.api.license.check()

      if (result.success && result.data) {
        set({
          status: result.data,
          isLoading: false,
          error: null
        })
      } else {
        set({
          isLoading: false,
          error: result.error || 'Failed to check license'
        })
      }
    } catch (error) {
      console.error('Failed to check license:', error)
      set({
        isLoading: false,
        error: error instanceof Error ? error.message : 'Unknown error'
      })
    }
  },

  deactivateLicense: async () => {
    set({ isLoading: true, error: null })

    try {
      const result = await window.api.license.deactivate()

      if (result.success) {
        // Recheck license to get personal status
        await get().checkLicense()
        set({
          isLoading: false,
          error: null,
          isSettingsModalOpen: false
        })
        return { success: true }
      } else {
        const error = result.error || 'Failed to deactivate license'
        set({
          isLoading: false,
          error
        })
        return { success: false, error }
      }
    } catch (error) {
      console.error('Failed to deactivate license:', error)
      const errorMsg = error instanceof Error ? error.message : 'Unknown error'
      set({
        isLoading: false,
        error: errorMsg
      })
      return { success: false, error: errorMsg }
    }
  },

  openCustomerPortal: async () => {
    set({ isLoading: true, error: null })

    try {
      const result = await window.api.license.openCustomerPortal()

      if (result.success) {
        set({ isLoading: false, error: null })
        return { success: true }
      } else {
        const error = result.error || 'Failed to open customer portal'
        set({ isLoading: false, error })
        return { success: false, error }
      }
    } catch (error) {
      console.error('Failed to open customer portal:', error)
      const errorMsg = error instanceof Error ? error.message : 'Unknown error'
      set({ isLoading: false, error: errorMsg })
      return { success: false, error: errorMsg }
    }
  },

  // Modal actions
  openSettingsModal: () => set({ isSettingsModalOpen: true, error: null }),
  closeSettingsModal: () => set({ isSettingsModalOpen: false, error: null })
}))
