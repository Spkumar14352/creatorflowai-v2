export const tracks = {
  video: 'Video', voiceover: 'Voiceover', dialogue: 'Dialogue', music: 'Background music', effects: 'Sound effects',
  ambience: 'Ambient sound', subtitles: 'Subtitles', text: 'Text overlays', branding: 'Branding',
}

export type Track = keyof typeof tracks
export type Clip = {
  id: string; track: Track; assetVersionId: string | null; text: string | null
  startMs: number; sourceMs: number; durationMs: number; volume: number; transition: 'cut' | 'fade'
}
export type TimelineDraft = { language: string; master: string; clips: Clip[] }
export const initialDraft: TimelineDraft = { language: 'en', master: '', clips: [] }

export function overlays(track: Track) {
  return track === 'subtitles' || track === 'text' || track === 'branding'
}

export function splitClip(clip: Clip, offset: number, nextId: string): [Clip, Clip] | null {
  if (!Number.isInteger(offset) || offset < 100 || clip.durationMs - offset < 100) return null
  return [{ ...clip, durationMs: offset }, {
    ...clip, id: nextId, startMs: clip.startMs + offset, sourceMs: clip.sourceMs + offset,
    durationMs: clip.durationMs - offset, transition: 'cut',
  }]
}

export function overlap(clips: Clip[]) {
  const ends: Partial<Record<Track, number>> = {}
  for (const clip of [...clips].sort((a, b) => a.startMs - b.startMs)) {
    if ((ends[clip.track] ?? 0) > clip.startMs) return true
    ends[clip.track] = clip.startMs + clip.durationMs
  }
  return false
}
