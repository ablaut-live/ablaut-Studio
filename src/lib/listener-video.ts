/**
 * Whether a listener wants the stage video on a video-flagged channel.
 *
 * Stage video exists for a translator who cannot see the platform. Everybody
 * else on the channel only wants the audio, and on a phone the camera track is
 * the expensive part of the stream by a wide margin, so the choice is
 * remembered per channel.
 *
 * Turning it off drops the LiveKit subscription rather than hiding the video
 * element. Hiding it would keep paying for every frame, which is the opposite
 * of the point.
 *
 * localStorage, not a cookie: the server never reads this, and localStorage is
 * already scoped to one browser profile.
 */

const STORAGE_KEY = 'ablaut.listenerVideo.v1'

type PreferenceStore = Record<string, boolean>

export function listenerVideoKey(eventSlug: string, channelSlug: string): string {
  return `${eventSlug}/${channelSlug}`
}

function readStore(): PreferenceStore {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)

    if (!raw) {
      return {}
    }

    const parsed: unknown = JSON.parse(raw)

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }

    return parsed as PreferenceStore
  } catch {
    return {}
  }
}

/**
 * Video is on unless this listener turned it off for this channel. A listener
 * who has never touched the toggle sees what the channel publishes.
 */
export function loadListenerVideoPreference(key: string): boolean {
  const stored = readStore()[key]

  return typeof stored === 'boolean' ? stored : true
}

export function saveListenerVideoPreference(key: string, showVideo: boolean): boolean {
  try {
    const store = readStore()
    store[key] = showVideo
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store))

    return true
  } catch {
    // A private window throws outright. The toggle still works for this
    // session; it just will not be remembered.
    return false
  }
}
