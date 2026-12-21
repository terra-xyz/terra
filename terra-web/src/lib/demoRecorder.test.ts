import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  canRecordCanvas,
  demoRecordingFilename,
  pickRecorderMime,
  startCanvasRecording,
} from './demoRecorder'

interface FakeRecorderOptions {
  support?: (mime: string) => boolean
  throwStart?: boolean
}

function installFakeMediaRecorder(opts: FakeRecorderOptions = {}) {
  class FakeMediaRecorder {
    static isTypeSupported(mime: string) {
      return (opts.support ?? ((m: string) => m === 'video/webm'))(mime)
    }
    state: 'inactive' | 'recording' = 'inactive'
    ondataavailable: ((event: { data: Blob }) => void) | null = null
    onstop: (() => void) | null = null
    onerror: (() => void) | null = null

    start() {
      if (opts.throwStart) throw new Error('recorder start denied')
      this.state = 'recording'
    }

    stop() {
      this.state = 'inactive'
      this.ondataavailable?.({ data: new Blob(['frame-bytes'], { type: 'video/webm' }) })
      this.onstop?.()
    }
  }
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('demo recorder helpers', () => {
  it('picks the first supported recording mime and skips throwing probes', () => {
    expect(
      pickRecorderMime((mime) => mime === 'video/webm;codecs=vp9' || mime === 'video/webm'),
    ).toBe('video/webm;codecs=vp9')
    expect(pickRecorderMime((mime) => mime === 'video/webm')).toBe('video/webm')
    expect(pickRecorderMime((mime) => mime === 'video/mp4')).toBe('video/mp4')
    expect(
      pickRecorderMime((mime) => {
        if (mime === 'video/webm;codecs=vp9') throw new Error('probe failed')
        return mime === 'video/webm;codecs=vp8'
      }),
    ).toBe('video/webm;codecs=vp8')
    expect(pickRecorderMime(() => false)).toBeNull()
    expect(pickRecorderMime()).toBeNull()
  })

  it('builds sanitized deterministic webm filenames', () => {
    expect(demoRecordingFilename('field observation/1', 0)).toBe(
      'terra-demo-fieldobservation1-1970-01-01T00-00-00-000Z.webm',
    )
    expect(demoRecordingFilename('', 0)).toBe(
      'terra-demo-demo-1970-01-01T00-00-00-000Z.webm',
    )
    expect(demoRecordingFilename('verification', 1_700_000_000_000)).toBe(
      'terra-demo-verification-2023-11-14T22-13-20-000Z.webm',
    )
  })

  it('reports canvas recordability only when captureStream and MediaRecorder exist', () => {
    const canvas = {
      captureStream: () => ({}) as MediaStream,
    } as unknown as HTMLCanvasElement
    expect(canRecordCanvas(null)).toBe(false)
    vi.stubGlobal('MediaRecorder', undefined)
    expect(canRecordCanvas(canvas)).toBe(false)

    installFakeMediaRecorder()
    expect(canRecordCanvas(canvas)).toBe(true)
    expect(canRecordCanvas({} as HTMLCanvasElement)).toBe(false)
    installFakeMediaRecorder({ support: () => false })
    expect(canRecordCanvas(canvas)).toBe(false)
  })

  it('records a canvas stream and returns all data chunks on stop', async () => {
    installFakeMediaRecorder()
    const track = { stop: vi.fn() }
    const captureStream = vi.fn(() => ({ getTracks: () => [track] }) as unknown as MediaStream)
    const canvas = { captureStream } as unknown as HTMLCanvasElement
    const handle = startCanvasRecording(canvas, { fps: 24 })
    expect(handle).not.toBeNull()
    expect(handle!.mimeType).toBe('video/webm')
    expect(captureStream).toHaveBeenCalledWith(24)

    const blob = await handle!.stop()
    expect(blob).not.toBeNull()
    expect(blob!.type).toBe('video/webm')
    expect(await blob!.text()).toBe('frame-bytes')
    expect(track.stop).toHaveBeenCalledTimes(1)
  })

  it('returns null when recording cannot start and reports the error', () => {
    expect(startCanvasRecording(null)).toBeNull()
    vi.stubGlobal('MediaRecorder', undefined)
    const canvas = {
      captureStream: () => ({ getTracks: () => [] }) as unknown as MediaStream,
    } as unknown as HTMLCanvasElement
    expect(startCanvasRecording(canvas)).toBeNull()

    installFakeMediaRecorder()
    const errors: string[] = []
    const failingCapture = {
      captureStream: () => {
        throw new Error('capture unavailable')
      },
    } as unknown as HTMLCanvasElement
    expect(
      startCanvasRecording(failingCapture, { onError: (message) => errors.push(message) }),
    ).toBeNull()
    expect(errors).toEqual(['capture unavailable'])

    const track = { stop: vi.fn() }
    const failingStart = {
      captureStream: () => ({ getTracks: () => [track] }) as unknown as MediaStream,
    } as unknown as HTMLCanvasElement
    installFakeMediaRecorder({ throwStart: true })
    const startErrors: string[] = []
    expect(
      startCanvasRecording(failingStart, { onError: (message) => startErrors.push(message) }),
    ).toBeNull()
    expect(startErrors).toEqual(['recorder start denied'])
    expect(track.stop).toHaveBeenCalled()
  })
})
