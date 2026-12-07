import { beforeEach, describe, expect, it } from 'vitest'

import {
  clearDevicePreset,
  describeCaptureError,
  describeDeviceMatch,
  loadDevicePreset,
  resolveDevice,
  saveDevicePreset,
  sortCamerasForMixer,
  videoConstraints,
} from '@/lib/speaker-devices'

function device(deviceId: string, label: string, kind: MediaDeviceKind = 'audioinput'): MediaDeviceInfo {
  return {
    deviceId,
    groupId: 'group',
    kind,
    label,
    toJSON: () => ({ deviceId, kind, label }),
  } as MediaDeviceInfo
}

const cable = device('id-cable', 'Line 2 (Virtual Audio Cable)')
const builtIn = device('id-builtin', 'Microphone Array')

describe('device preset storage', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('round-trips a preset for one channel', () => {
    const camera = device('id-vmix', 'vMix Video YV12', 'videoinput')

    saveDevicePreset('swiss-2026', 'ro', { cam: camera, mic: cable })

    const stored = loadDevicePreset('swiss-2026', 'ro')

    expect(stored?.micId).toBe('id-cable')
    expect(stored?.micLabel).toBe('Line 2 (Virtual Audio Cable)')
    expect(stored?.camLabel).toBe('vMix Video YV12')
  })

  it('keeps channels apart and clears only the one asked for', () => {
    saveDevicePreset('swiss-2026', 'ro', { mic: cable })
    saveDevicePreset('swiss-2026', 'fr', { mic: builtIn })

    clearDevicePreset('swiss-2026', 'ro')

    expect(loadDevicePreset('swiss-2026', 'ro')).toBeNull()
    expect(loadDevicePreset('swiss-2026', 'fr')?.micId).toBe('id-builtin')
  })

  it('returns null for a channel that was never saved', () => {
    expect(loadDevicePreset('swiss-2026', 'de')).toBeNull()
  })
})

describe('resolving a saved device', () => {
  it('matches on the device id first', () => {
    const match = resolveDevice('id-cable', 'Line 2 (Virtual Audio Cable)', [builtIn, cable])

    expect(match.status).toBe('matched-id')
  })

  it('falls back to the label when the id was regenerated', () => {
    const renumbered = device('id-new', 'Line 2 (Virtual Audio Cable)')
    const match = resolveDevice('id-cable', 'Line 2 (Virtual Audio Cable)', [builtIn, renumbered])

    expect(match.status).toBe('matched-label')
    expect(match.status === 'matched-label' && match.device.deviceId).toBe('id-new')
  })

  it('refuses to guess when two devices share a label', () => {
    const first = device('id-a', 'Line 2 (Virtual Audio Cable)')
    const second = device('id-b', 'Line 2 (Virtual Audio Cable)')
    const match = resolveDevice('id-gone', 'Line 2 (Virtual Audio Cable)', [first, second])

    expect(match.status).toBe('ambiguous')
    expect(describeDeviceMatch(match, 'microphone')).toContain('Confirm which one')
  })

  it('reports a missing device rather than silently choosing another', () => {
    const match = resolveDevice('id-gone', 'vMix Video YV12', [builtIn])

    expect(match.status).toBe('missing')
    expect(describeDeviceMatch(match, 'camera')).toContain('was not found')
  })

  it('says nothing was saved when the preset is empty', () => {
    expect(resolveDevice(null, null, [builtIn]).status).toBe('none')
  })
})

describe('camera ordering for a mixer machine', () => {
  it('puts the vMix YV12 feed first and leaves the input untouched', () => {
    const input = [
      device('1', 'Blackmagic WDM Capture', 'videoinput'),
      device('2', 'NDI Webcam Video 1', 'videoinput'),
      device('3', 'vMix Video', 'videoinput'),
      device('4', 'vMix Video YV12', 'videoinput'),
    ]

    const sorted = sortCamerasForMixer(input)

    expect(sorted.map((camera) => camera.label)).toEqual([
      'vMix Video YV12',
      'vMix Video',
      'NDI Webcam Video 1',
      'Blackmagic WDM Capture',
    ])
    expect(input[0].label).toBe('Blackmagic WDM Capture')
  })
})

describe('video constraints', () => {
  it('pins the device exactly so a missing camera throws instead of substituting', () => {
    expect(videoConstraints('id-vmix').deviceId).toEqual({ exact: 'id-vmix' })
    expect(videoConstraints().deviceId).toBeUndefined()
  })

  it('asks for 720p25, enough for lip reading', () => {
    expect(videoConstraints('id-vmix').resolution).toEqual({ frameRate: 25, height: 720, width: 1280 })
  })
})

describe('capture errors', () => {
  function err(name: string) {
    const error = new Error(name)
    error.name = name
    return error
  }

  it('points at the application holding the device, not at permissions', () => {
    const message = describeCaptureError(err('NotReadableError'), 'camera')

    expect(message).toContain('in use by another application')
    expect(message).toContain('vMix')
    expect(message).not.toContain('Allow it')
  })

  it('treats AbortError the same way, since it means the same thing in practice', () => {
    expect(describeCaptureError(err('AbortError'), 'camera')).toContain('in use by another application')
  })

  it('only talks about permission when permission is the problem', () => {
    const message = describeCaptureError(err('NotAllowedError'), 'microphone')

    expect(message).toContain('blocked')
    expect(message).not.toContain('in use by another application')
  })

  it('distinguishes a missing device from a stale saved one', () => {
    expect(describeCaptureError(err('NotFoundError'), 'camera')).toContain('No camera was found')
    expect(describeCaptureError(err('OverconstrainedError'), 'camera')).toContain('no longer matches')
  })

  it('still says something useful for an unknown failure', () => {
    expect(describeCaptureError(err('WeirdError'), 'camera')).toContain('could not be opened')
    expect(describeCaptureError('not an error', 'camera')).toContain('could not be opened')
  })
})
