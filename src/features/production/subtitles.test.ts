import { describe, expect, it } from 'vitest'
import { importSubtitles, serializeSubtitles } from './subtitles'
import { renderFormat } from './renderProfiles'

describe('timeline subtitles and render profiles', () => {
  it('round trips multilingual timings in SRT and WebVTT', () => {
    const cues=importSubtitles('1\n00:00:00,200 --> 00:00:02,200\nతెలుగు · हिंदी · தமிழ்',()=> 'cue')
    expect(cues[0]).toMatchObject({startMs:200,durationMs:2000})
    expect(importSubtitles(serializeSubtitles(cues,'vtt'),()=> 'cue')).toEqual(cues)
    expect(importSubtitles(serializeSubtitles(cues,'srt'),()=> 'cue')).toEqual(cues)
  })

  it('rejects overlapping timing and unsupported profile settings', () => {
    expect(()=>importSubtitles('WEBVTT\n\n00:00.000 --> 00:02.000\nA\n\n00:01.000 --> 00:03.000\nB',()=> 'cue')).toThrow(/overlap/)
    expect(()=>renderFormat('portrait-720',60)).toThrow(/Unsupported/)
    expect(renderFormat('portrait-720',25)).toMatchObject({width:720,height:1280,fps:25})
  })
})
