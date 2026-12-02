# Phase 7E performance measurements

## Frontend

The Phase 7D Vite build emitted the signed-in Studio entry at 473.77 kB raw and 123.64 kB gzip. Phase 7E moves major pages to route-level chunks and emits the Studio entry at 146.92 kB raw and 41.61 kB gzip. The main entry stayed at 127.28 kB gzip. The Studio chunk is about 66% smaller when compressed. These are build artifacts, with no measured hosted load time or total navigation savings. React keeps the workspace shell visible while loading a deferred page.

## Local moving-source renders

The Cloud host reported five Intel Xeon Platinum 8573C logical CPUs. FFmpeg 7.1.5 CPU encoding used libx264, Noto Sans Telugu, a moving test pattern, video overlays, two audio tracks, and 12 clips. Times cover the render and complete output decode. Temp bytes include generated sources and output. Output checks also included container metadata, exact profile, duration and SHA-256.

| Composition | Output | Render + validation | Master bytes | Output bytes | Temp bytes |
| --- | --- | ---: | ---: | ---: | ---: |
| 30-second portrait | 720 × 1280 at 24 fps | 14.00 s | 6,512,190 | 1,816,522 | 11,062,449 |
| 60-second landscape | 1280 × 720 at 24 fps | 26.14 s | 13,058,603 | 3,625,233 | 19,417,573 |
| 90-second landscape | 1920 × 1080 at 24 fps | 42.82 s | 19,585,672 | 5,310,464 | 27,629,873 |
| Five-minute landscape | 1920 × 1080 at 24 fps | 127.00 s | 65,306,984 | 17,076,329 | 85,117,050 |

Peak FFmpeg memory was not captured. The fixtures are synthetic, including audio and Telugu captions. Encoding and decode were measured. Source acquisition, hosted upload, Storage and live scheduler throughput were not measured. The 60- and 90-second masters exceeded the existing standard 8 MiB input ceiling, so those measurements used the local benchmark mode.

The extended profile is disabled by default. It permits up to 300 seconds at 1080p and 24 fps, 24 clips, 64 MiB per source, 256 MiB total sources, and 32 MiB output, subject to host, lease and workspace storage prerequisites. The worker reuses verified originals and uses disk-backed upload. Hosted interruption tests remain pending. Segment stitching, longer durations, 4K and 60 fps remain out of scope for this measured profile.

```sh
CFA_RENDER_FONT_TE=/path/to/NotoSansTelugu-Regular.ttf npm run benchmark:render -- OUTPUT_DIRECTORY landscape-1080-5m 300
```
