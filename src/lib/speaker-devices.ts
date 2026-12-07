/**
 * Per-channel microphone and camera presets for the speaker page.
 *
 * Operators publish from the same machine every week and should not have to
 * hunt through a twenty-entry device list each morning. The selection is
 * remembered per channel in localStorage: device ids are meaningless on another
 * machine, and localStorage is already scoped to one machine and browser
 * profile.
 *
 * Cookies would be the wrong tool here. They ride on every request to the
 * domain for data the server never reads, and the 4 KB per cookie limit crowds
 * fast once each channel holds two ids and two labels.
 */

import type { VideoCaptureOptions } from 'livekit-client'

const STORAGE_KEY = 'ablaut.devices.v1'

export type DevicePreset = {
  camId: null | string
  camLabel: null | string
  micId: null | string
  micLabel: null | string
  savedAt: string
}

export type DeviceMatch =
  | { candidates: MediaDeviceInfo[]; device: MediaDeviceInfo; status: 'ambiguous' }
  | { device: MediaDeviceInfo; status: 'matched-id' | 'matched-label' }
  | { label: null | string; status: 'missing' }
  | { status: 'none' }

type PresetStore = Record<string, DevicePreset>

/**
 * localStorage throws outright in a private window. A speaker page that cannot
 * store presets should say so, not fail silently.
 */
export function devicePresetsAvailable(): boolean {
  try {
    const probe = '__ablaut_probe__'
    window.localStorage.setItem(probe, '1')
    window.localStorage.removeItem(probe)

    return true
  } catch {
    return false
  }
}

function readStore(): PresetStore {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)

    if (!raw) {
      return {}
    }

    return JSON.parse(raw) as PresetStore
  } catch {
    return {}
  }
}

function writeStore(store: PresetStore): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store))

    return true
  } catch {
    return false
  }
}

function presetKey(eventSlug: string, channelSlug: string): string {
  return `${eventSlug}/${channelSlug}`
}

export function loadDevicePreset(eventSlug: string, channelSlug: string): DevicePreset | null {
  return readStore()[presetKey(eventSlug, channelSlug)] ?? null
}

export function saveDevicePreset(
  eventSlug: string,
  channelSlug: string,
  devices: { cam?: MediaDeviceInfo | null; mic?: MediaDeviceInfo | null },
): boolean {
  const store = readStore()

  store[presetKey(eventSlug, channelSlug)] = {
    camId: devices.cam?.deviceId ?? null,
    camLabel: devices.cam?.label ?? null,
    micId: devices.mic?.deviceId ?? null,
    micLabel: devices.mic?.label ?? null,
    savedAt: new Date().toISOString(),
  }

  return writeStore(store)
}

export function clearDevicePreset(eventSlug: string, channelSlug: string): boolean {
  const store = readStore()
  delete store[presetKey(eventSlug, channelSlug)]

  return writeStore(store)
}

/**
 * Four steps, most reliable first. Never fall back to the default device: a
 * silent fallback publishes whatever the browser picked, and nobody notices
 * until the translator says so.
 */
export function resolveDevice(
  savedId: null | string,
  savedLabel: null | string,
  available: MediaDeviceInfo[],
): DeviceMatch {
  if (!savedId && !savedLabel) {
    return { status: 'none' }
  }

  // 1. Exact device id. With permission persisted on HTTPS, Chrome keeps ids
  //    stable across sessions, so this is the usual path.
  const byId = available.find((device) => device.deviceId === savedId)

  if (byId) {
    return { device: byId, status: 'matched-id' }
  }

  // 2. Exact label. Covers a cleared permission that regenerated the ids.
  const byLabel = available.filter((device) => device.label && device.label === savedLabel)

  if (byLabel.length === 1) {
    return { device: byLabel[0], status: 'matched-label' }
  }

  // 3. Two devices share the label. Preselect, but make the operator confirm.
  if (byLabel.length > 1) {
    return { candidates: byLabel, device: byLabel[0], status: 'ambiguous' }
  }

  return { label: savedLabel, status: 'missing' }
}

export function describeDeviceMatch(match: DeviceMatch, kind: 'camera' | 'microphone'): null | string {
  if (match.status === 'missing') {
    return `Saved ${kind} "${match.label}" was not found. Pick one before publishing.`
  }

  if (match.status === 'ambiguous') {
    return `More than one ${kind} is called "${match.device.label}". Confirm which one to use.`
  }

  return null
}

/**
 * On a vMix machine the camera list runs to roughly twenty entries. Put the
 * likely ones at the top; YV12 first, because it is already in a planar format
 * the encoder wants and skips one colour conversion.
 */
export function sortCamerasForMixer(cameras: MediaDeviceInfo[]): MediaDeviceInfo[] {
  const rank = (camera: MediaDeviceInfo): number => {
    const label = camera.label || ''

    if (label.includes('vMix Video') && label.includes('YV12')) {
      return 0
    }

    if (label.includes('vMix Video')) {
      return 1
    }

    if (label.includes('NDI')) {
      return 2
    }

    return 3
  }

  return [...cameras].sort((first, second) => rank(first) - rank(second))
}

/**
 * The translator is reading lips, so motion matters far more than sharpness.
 *
 * exact, not ideal: a missing device should throw an error the page can catch
 * and report, rather than quietly selecting the wrong input.
 */
export function videoConstraints(deviceID?: string): VideoCaptureOptions {
  return {
    deviceId: deviceID ? { exact: deviceID } : undefined,
    resolution: {
      frameRate: 25,
      height: 720,
      width: 1280,
    },
  }
}

/**
 * Turns a getUserMedia failure into something an operator can act on.
 *
 * The distinction that matters in a hall: NotAllowedError means the browser
 * or the person refused, while NotReadableError means permission was granted
 * and the device still would not open — nearly always because another
 * application already holds it. On a mixer machine that is usually vMix, and
 * telling someone to "allow permission" when vMix has the camera sends them
 * looking in the wrong place entirely.
 */
export function describeCaptureError(error: unknown, kind: 'camera' | 'microphone'): string {
  const name = error instanceof Error ? error.name : ''

  switch (name) {
    case 'NotReadableError':
    case 'AbortError':
      return `The ${kind} is in use by another application, so the browser could not start it. Close whatever is holding it — on a mixer machine that is usually vMix, or another browser tab — then refresh devices.`
    case 'NotAllowedError':
      return `${kind === 'camera' ? 'Camera' : 'Microphone'} access was blocked. Allow it for this site in the browser's address bar, then refresh devices.`
    case 'NotFoundError':
      return `No ${kind} was found on this computer.`
    case 'OverconstrainedError':
      return `The saved ${kind} no longer matches a device on this computer. Pick one from the list.`
    default:
      return `The ${kind} could not be opened${name ? ` (${name})` : ''}.`
  }
}
