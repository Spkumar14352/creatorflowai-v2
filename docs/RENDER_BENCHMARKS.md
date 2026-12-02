# Phase 7B benchmark evidence

The local Cloud host reported five Intel Xeon Platinum 8573C logical CPUs. FFmpeg 7.1.5 used CPU libx264 and AAC, with two encoder threads. The synthetic fixture used a low-complexity master, two audio tracks, fades, and burned Telugu text using a Noto TTF. Output checks included FFprobe, full decode, byte count and SHA-256. The test also extracted a rendered subtitle frame and checked for visible light glyph pixels on a dark source.

| Fixture | Verified output | Render and verification | File size |
| --- | --- | --- | --- |
| 30-second portrait | 720 × 1280, 25 fps, 30 seconds | 6.17 s | 79,858 B |
| 90-second landscape | 1920 × 1080, 30 fps, 90 seconds | 30.60 s | 333,971 B |
| 5-minute landscape | Rejected at the 90-second renderer limit | No render | No artifact |

Short smoke runs also rendered Hindi in 720 × 720 at 24 fps and Tamil in 1280 × 720 at 30 fps with their respective Noto fonts. Both outputs passed the full decode and visible-glyph checks. This verifies render execution, with no visual typography certification.
These low-complexity synthetic results do not bound runtime, size or quality for typical video. Per-process peak memory was not measured. The local benchmark directory, including sources, outputs, subtitle frames and screenshots, used under 4 MiB at capture. Production activation remains operator-gated. The 10-, 30- and 60-minute profiles and 4K were not benchmarked.

The 3-second FFmpeg smoke also generates an actual poster, duration-checked proxy and non-silent waveform. The local TUS fixture pauses a 13 MiB transfer at the first acknowledged 6 MiB offset, resumes the same upload and checks SHA-256. Disposable PostgreSQL fixtures exercise render lease recovery and upload quota/finalization. Hosted Storage and independent PostgreSQL workers remain a staging check.

```bash
export CFA_RENDER_FONT_TE=/path/to/NotoSansTelugu-Regular.ttf
npm run test:render
node scripts/tus-smoke.mjs
node scripts/render-smoke.mjs /tmp/cfa-profile-30 30 portrait-720 25
node scripts/render-smoke.mjs /tmp/cfa-profile-90 90 landscape-1080 30
node scripts/render-smoke.mjs /tmp/cfa-cap-300 300 landscape-720 24
```
