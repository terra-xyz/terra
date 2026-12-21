// Demo recording export.
//
// Preferred path: MediaRecorder over the live Cesium canvas captureStream()
// (canvas.captureStream works with preserveDrawingBuffer: false while the
// scene renders). When MediaRecorder / captureStream is unavailable or the
// recording yields no data, callers fall back to a proof-snapshot still PNG.

export interface DemoRecorderHandle {
  stop: () => Promise<Blob | null>
  cancel: () => void
  mimeType: string
}

const MIME_CANDIDATES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
  'video/mp4',
] as const

export function pickRecorderMime(
  isTypeSupported?: (mime: string) => boolean,
): string | null {
  const supports =
    isTypeSupported ??
    (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
      ? (mime: string) => MediaRecorder.isTypeSupported(mime)
      : undefined)
  if (!supports) return null
  for (const mime of MIME_CANDIDATES) {
    try {
      if (supports(mime)) return mime
    } catch {
      // ignore unsupported probe
    }
  }
  return null
}

export function demoRecordingFilename(scenario: string, at = Date.now()): string {
  const safe = scenario.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'demo'
  const stamp = new Date(at).toISOString().replace(/[:.]/g, '-')
  return `terra-demo-${safe}-${stamp}.webm`
}

export function canRecordCanvas(canvas: HTMLCanvasElement | null): boolean {
  if (!canvas) return false
  if (typeof MediaRecorder === 'undefined') return false
  const maybe = canvas as HTMLCanvasElement & {
    captureStream?: (fps?: number) => MediaStream
  }
  return typeof maybe.captureStream === 'function' && pickRecorderMime() !== null
}

/**
 * Start recording a canvas. Returns null when the browser cannot record this
 * canvas (caller should offer the proof-snapshot fallback instead).
 */
export function startCanvasRecording(
  canvas: HTMLCanvasElement | null,
  opts: { fps?: number; onError?: (message: string) => void } = {},
): DemoRecorderHandle | null {
  if (!canvas || typeof MediaRecorder === 'undefined') return null
  const mimeType = pickRecorderMime()
  if (!mimeType) return null
  const withStream = canvas as HTMLCanvasElement & {
    captureStream?: (fps?: number) => MediaStream
  }
  if (typeof withStream.captureStream !== 'function') return null

  let stream: MediaStream
  try {
    stream = withStream.captureStream(opts.fps ?? 30)
  } catch (error) {
    opts.onError?.(error instanceof Error ? error.message : String(error))
    return null
  }

  const chunks: BlobPart[] = []
  let recorder: MediaRecorder
  try {
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_000_000 })
  } catch (error) {
    opts.onError?.(error instanceof Error ? error.message : String(error))
    stream.getTracks().forEach((track) => track.stop())
    return null
  }

  let stopped = false
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) chunks.push(event.data)
  }
  try {
    recorder.start(500)
  } catch (error) {
    opts.onError?.(error instanceof Error ? error.message : String(error))
    stream.getTracks().forEach((track) => track.stop())
    return null
  }

  const cleanupTracks = () => {
    stream.getTracks().forEach((track) => track.stop())
  }

  return {
    mimeType,
    cancel: () => {
      if (stopped) return
      stopped = true
      try {
        if (recorder.state !== 'inactive') recorder.stop()
      } catch {
        // ignore
      }
      cleanupTracks()
    },
    stop: () =>
      new Promise<Blob | null>((resolve) => {
        if (stopped) {
          resolve(chunks.length > 0 ? new Blob(chunks, { type: mimeType }) : null)
          return
        }
        const finish = () => {
          stopped = true
          cleanupTracks()
          resolve(chunks.length > 0 ? new Blob(chunks, { type: mimeType }) : null)
        }
        recorder.onstop = finish
        recorder.onerror = finish
        try {
          if (recorder.state !== 'inactive') recorder.stop()
          else finish()
        } catch {
          finish()
        }
      }),
  }
}
