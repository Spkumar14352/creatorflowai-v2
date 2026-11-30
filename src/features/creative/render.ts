import type { Draft, Slide } from './data'

export function dimensions(kind: 'thumbnail' | 'carousel', preset: string) {
  if (kind === 'thumbnail') return { width: 1280, height: 720 }
  return { width: 1080, height: preset === 'portrait' ? 1350 : 1080 }
}

function lines(context: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const result: string[] = []
  for (const paragraph of text.split('\n')) {
    let current = ''
    for (const word of paragraph.split(/\s+/)) {
      const next = current ? current + ' ' + word : word
      if (current && context.measureText(next).width > maxWidth) {
        result.push(current)
        current = word
      } else current = next
    }
    result.push(current)
  }
  return result
}

export async function drawSlide(kind: 'thumbnail' | 'carousel', draft: Draft, slide: Slide,
  image: ImageBitmap | null, index: number, font: string) {
  const { width, height } = dimensions(kind, draft.preset)
  const format = kind === 'thumbnail' ? { ...draft, ...slide } : draft
  if (document.fonts) await document.fonts.ready
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('This browser cannot render the design.')
  context.fillStyle = format.background
  context.fillRect(0, 0, width, height)
  if (image) {
    const scale = Math.max(width / image.width, height / image.height) * format.imageScale / 100
    const imageWidth = image.width * scale
    const imageHeight = image.height * scale
    context.drawImage(image, (width - imageWidth) * format.imagePosition / 100, (height - imageHeight) / 2, imageWidth, imageHeight)
    const shade = context.createLinearGradient(0, 0, width, height)
    shade.addColorStop(0, 'rgba(0,0,0,.76)')
    shade.addColorStop(1, 'rgba(0,0,0,.27)')
    context.fillStyle = shade
    context.fillRect(0, 0, width, height)
  }
  const padding = width * 0.075
  const limit = width - padding * 2
  const fontSize = Math.max(24, Math.min(130, format.fontSize))
  context.fillStyle = format.foreground
  context.textBaseline = 'top'
  context.font = `800 ${fontSize}px ${font}`
  const headline = lines(context, slide.headline, limit).slice(0, 4)
  let y = height * 0.18
  for (const line of headline) {
    context.fillText(line, padding, y, limit)
    y += fontSize * 1.12
  }
  context.font = `500 ${Math.max(24, fontSize * 0.45)}px ${font}`
  y += 20
  for (const line of lines(context, slide.body, limit)) {
    if (y > height - padding * 1.6) break
    context.fillText(line, padding, y, limit)
    y += Math.max(30, fontSize * 0.54)
  }
  if (kind === 'carousel') {
    context.font = `700 28px ${font}`
    context.fillText(String(index + 1) + ' / ' + String(draft.slides.length), padding, height - padding)
  }
  return canvas
}

export function canvasBlob(canvas: HTMLCanvasElement, mime = 'image/png') {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(blob)
    else reject(new Error('Could not encode the design.'))
  }, mime, 0.92))
}
