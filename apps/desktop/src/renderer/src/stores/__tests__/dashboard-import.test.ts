import { describe, it, expect, vi } from 'vitest'

const create = vi.fn(async (input: unknown) => ({
  success: true,
  data: { id: 'd1', ...(input as object) }
}))
vi.stubGlobal('window', { api: { dashboards: { create } } })

import { useDashboardStore } from '../dashboard-store'

describe('importing a dashboard file', () => {
  it('turns off its refresh schedule so it never runs SQL in the background on its own', async () => {
    const file = JSON.stringify({
      dashboard: {
        name: 'Shared',
        widgets: [],
        refreshSchedule: { enabled: true, preset: 'every_minute' }
      }
    })
    await useDashboardStore.getState().importDashboard(file)
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][0]).toMatchObject({
      refreshSchedule: { enabled: false, preset: 'every_minute' }
    })
  })
})
