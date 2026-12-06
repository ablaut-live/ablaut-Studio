import { describe, expect, it } from 'vitest'

import {
  compressorCurvePoints,
  compressorOutputDb,
  DEFAULT_DYNAMICS,
  DYNAMICS_PRESETS,
  type DynamicsPresetName,
} from '@/lib/speaker-dynamics'

const presetNames = Object.keys(DYNAMICS_PRESETS) as DynamicsPresetName[]

describe('compressor transfer curve', () => {
  it('leaves signal below the knee untouched', () => {
    expect(compressorOutputDb(-50, -24, 3, 12)).toBeCloseTo(-50, 5)
  })

  it('applies the ratio well above the knee', () => {
    // -10 dB in, threshold -24, ratio 3 → -24 + 14/3
    expect(compressorOutputDb(-10, -24, 3, 12)).toBeCloseTo(-24 + 14 / 3, 5)
  })

  it('bends gradually through the knee instead of cornering', () => {
    const belowKnee = compressorOutputDb(-31, -24, 3, 12)
    const atThreshold = compressorOutputDb(-24, -24, 3, 12)
    const aboveKnee = compressorOutputDb(-17, -24, 3, 12)

    // Inside the knee the output is already below the 1:1 line, but not yet
    // at the full ratio.
    expect(atThreshold).toBeLessThan(-24)
    expect(atThreshold).toBeGreaterThan(-24 + 0 / 3 - 2)
    expect(belowKnee).toBeCloseTo(-31, 1)
    expect(aboveKnee).toBeLessThan(-17)
  })

  it('is monotonic — louder in is never quieter out', () => {
    let previous = -Infinity

    for (let inputDb = -60; inputDb <= 0; inputDb += 1) {
      const outputDb = compressorOutputDb(inputDb, -24, 4, 10)

      expect(outputDb).toBeGreaterThanOrEqual(previous)
      previous = outputDb
    }
  })

  it('reduces to a hard knee when the knee is zero', () => {
    expect(compressorOutputDb(-24.5, -24, 4, 0)).toBeCloseTo(-24.5, 5)
    expect(compressorOutputDb(-20, -24, 4, 0)).toBeCloseTo(-23, 5)
  })
})

describe('curve points for the drawing', () => {
  it('spans -60 dB to 0 dB and never exceeds full scale', () => {
    const points = compressorCurvePoints(-24, 3, 12, 0)

    expect(points[0].inputDb).toBe(-60)
    expect(points[points.length - 1].inputDb).toBe(0)

    for (const point of points) {
      expect(point.outputDb).toBeLessThanOrEqual(0)
    }
  })

  it('shifts upward when extra output gain is added', () => {
    const plain = compressorCurvePoints(-24, 3, 12, 0)
    const lifted = compressorCurvePoints(-24, 3, 12, 6)

    expect(lifted[0].outputDb).toBeCloseTo(plain[0].outputDb + 6, 5)
  })
})

describe('presets', () => {
  it('add no output gain of their own', () => {
    // Chrome's compressor already applies an internal makeup gain, so stacking
    // more on top is what clips the encoder.
    for (const name of presetNames) {
      expect(DYNAMICS_PRESETS[name].settings.makeupGain).toBe(0)
    }
  })

  it('keep the gate threshold below the compressor threshold', () => {
    // A gate that closes above where the compressor starts working would chop
    // speech the compressor is still shaping.
    for (const name of presetNames) {
      const settings = DYNAMICS_PRESETS[name].settings

      expect(settings.gateThreshold).toBeLessThan(settings.compressorThreshold)
    }
  })

  it('dip the room rather than muting it', () => {
    for (const name of presetNames) {
      const range = DYNAMICS_PRESETS[name].settings.gateRange

      expect(range).toBeGreaterThan(0)
      expect(range).toBeLessThanOrEqual(30)
    }
  })

  it('leave everything off by default', () => {
    expect(DEFAULT_DYNAMICS.compressorEnabled).toBe(false)
    expect(DEFAULT_DYNAMICS.gateEnabled).toBe(false)
  })
})
