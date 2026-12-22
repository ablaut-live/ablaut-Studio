/**
 * Lines the speaker's sound up with the stage video.
 *
 * Video takes longer than audio to capture and encode, so on the listener
 * page the voice usually arrives a little before the picture. Delaying the
 * audio before it is published brings them back together. The amount depends
 * on the camera and the machine, so the operator sets it by eye, once per
 * channel, and this browser remembers it.
 */

export const MAX_AUDIO_DELAY_MS = 1000

const STORAGE_KEY = 'ablaut.speakerAudioDelay.v1'

export type AudioDelay = {
  close: () => Promise<void>
  outputTrack: MediaStreamTrack
  setDelay: (ms: number) => void
}

export function clampAudioDelay(ms: number): number {
  return Number.isFinite(ms) ? Math.min(MAX_AUDIO_DELAY_MS, Math.max(0, Math.round(ms))) : 0
}

/** Routes the track through a delay line and returns the delayed track to publish. */
export async function createAudioDelay(inputTrack: MediaStreamTrack, delayMs: number): Promise<AudioDelay> {
  // 48 kHz matches Opus, so nothing resamples on the way out.
  const context = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 })

  if (context.state === 'suspended') {
    await context.resume()
  }

  const source = context.createMediaStreamSource(new MediaStream([inputTrack]))
  const delay = context.createDelay(MAX_AUDIO_DELAY_MS / 1000)
  const destination = context.createMediaStreamDestination()

  delay.delayTime.value = clampAudioDelay(delayMs) / 1000
  source.connect(delay)
  delay.connect(destination)

  return {
    close: async () => {
      source.disconnect()
      delay.disconnect()
      await context.close()
    },
    outputTrack: destination.stream.getAudioTracks()[0],
    // A short ramp: a jump in delay time is heard as a click or a pitch blip.
    setDelay: (ms: number) => delay.delayTime.setTargetAtTime(clampAudioDelay(ms) / 1000, context.currentTime, 0.05),
  }
}

function key(eventSlug: string, channelSlug: string): string {
  return `${eventSlug}/${channelSlug}`
}

export function loadAudioDelay(eventSlug: string, channelSlug: string): number {
  try {
    const store = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>
    const value = store[key(eventSlug, channelSlug)]

    return typeof value === 'number' ? clampAudioDelay(value) : 0
  } catch {
    return 0
  }
}

export function saveAudioDelay(eventSlug: string, channelSlug: string, ms: number): void {
  try {
    const store = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>
    store[key(eventSlug, channelSlug)] = clampAudioDelay(ms)
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
  } catch {
    // A private window: the setting lasts until the page closes.
  }
}
