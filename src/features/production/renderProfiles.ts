export const renderProfiles = {
  'landscape-720': { width: 1280, height: 720, label: 'Landscape 720p' },
  'portrait-720': { width: 720, height: 1280, label: 'Portrait 720p' },
  'square-720': { width: 720, height: 720, label: 'Square 720p' },
  'landscape-1080-5m': { width: 1920, height: 1080, label: 'Landscape 1080p · up to 5 min' },
  'landscape-1080': { width: 1920, height: 1080, label: 'Landscape 1080p' },
} as const

export type RenderProfile = keyof typeof renderProfiles
export const frameRates = [24, 25, 30] as const
export type FrameRate = typeof frameRates[number]

export function renderFormat(profile: string, fps: number) {
  if (!Object.hasOwn(renderProfiles, profile) || !(frameRates as readonly number[]).includes(fps) || (profile==='landscape-1080-5m'&&fps!==24)) {
    throw new Error('Unsupported output profile')
  }
  return { ...renderProfiles[profile as RenderProfile], fps }
}
