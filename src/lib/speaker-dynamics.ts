/**
 * Gate and compressor for speakers on a plain microphone.
 *
 * A console channel strip already does this in hardware. A laptop or USB
 * microphone has nothing in front of it, so every listener gets whatever
 * distance the speaker happened to stand at. This chain fills that gap.
 *
 * It is deliberately NOT the browser's auto gain control. AGC is an opaque
 * algorithm that pumps between sentences, lifts the noise floor and changes
 * behaviour between browser versions. These are explicit parameters the
 * operator sets and can see working on a meter. Running both at once is the
 * one combination to avoid: two automatic gain stages fight each other, so
 * enabling the compressor turns AGC off.
 *
 * The chain:
 *
 *   source → highpass → gate (worklet) → compressor → makeup gain → destination
 *
 * The destination is a MediaStreamAudioDestinationNode whose track is what gets
 * published, in place of the raw microphone track.
 */

export const GATE_WORKLET_URL = '/worklets/ablaut-gate.js'

export type DynamicsSettings = {
  compressorAttack: number
  compressorEnabled: boolean
  compressorKnee: number
  compressorRatio: number
  compressorRelease: number
  compressorThreshold: number
  gateEnabled: boolean
  gateHold: number
  gateRange: number
  gateRelease: number
  gateThreshold: number
  highpassEnabled: boolean
  makeupGain: number
}

export type DynamicsMeter = {
  compressorReductionDb: number
  gateInputDb: number
  gateOpen: boolean
  outputDb: number
  outputClipping: boolean
}

export type DynamicsPresetName = 'gentle' | 'noisyRoom' | 'strong'

/**
 * Presets come first in the UI. Someone setting up a microphone five minutes
 * before a service wants a working starting point, not six sliders.
 */
export const DYNAMICS_PRESETS: Record<DynamicsPresetName, { description: string; label: string; settings: DynamicsSettings }> = {
  gentle: {
    description: 'A quiet room and a speaker who stays near the microphone.',
    label: 'Gentle',
    settings: {
      compressorAttack: 0.01,
      compressorEnabled: true,
      compressorKnee: 12,
      compressorRatio: 3,
      compressorRelease: 0.2,
      compressorThreshold: -24,
      gateEnabled: false,
      gateHold: 0.15,
      gateRange: 20,
      gateRelease: 0.25,
      gateThreshold: -50,
      highpassEnabled: true,
      makeupGain: 0,
    },
  },
  noisyRoom: {
    description: 'Air conditioning, traffic or chatter between sentences.',
    label: 'Noisy room',
    settings: {
      compressorAttack: 0.008,
      compressorEnabled: true,
      compressorKnee: 10,
      compressorRatio: 4,
      compressorRelease: 0.22,
      compressorThreshold: -22,
      gateEnabled: true,
      gateHold: 0.2,
      gateRange: 22,
      gateRelease: 0.3,
      gateThreshold: -42,
      highpassEnabled: true,
      makeupGain: 0,
    },
  },
  strong: {
    description: 'A speaker who moves around, or swings between whisper and shout.',
    label: 'Strong',
    settings: {
      compressorAttack: 0.005,
      compressorEnabled: true,
      compressorKnee: 8,
      compressorRatio: 6,
      compressorRelease: 0.18,
      compressorThreshold: -28,
      gateEnabled: true,
      gateHold: 0.18,
      gateRange: 25,
      gateRelease: 0.28,
      gateThreshold: -45,
      highpassEnabled: true,
      makeupGain: 0,
    },
  },
}

export const DEFAULT_DYNAMICS: DynamicsSettings = {
  ...DYNAMICS_PRESETS.gentle.settings,
  compressorEnabled: false,
  gateEnabled: false,
}

/**
 * Soft-knee transfer curve, matching the DynamicsCompressorNode definition.
 * Used to draw the curve so the knee is something you can see rather than a
 * number you have to imagine.
 *
 * One caveat worth knowing before reading the drawing as absolute levels:
 * Chrome's DynamicsCompressorNode applies an internal makeup gain that the
 * spec does not describe. Measured on this graph at threshold -24, ratio 3,
 * knee 12, it adds a flat +7.2 dB below the threshold, and it scales back
 * above it so that a 0 dBFS input still lands under 0 dBFS out. The node is
 * therefore self-protecting against clipping, which is why the presets here
 * add no makeup of their own: stacking more on top is what would clip the
 * Opus encoder.
 *
 * The curve below is the shape — where compression starts, how soft the knee
 * is, how hard the ratio bites — and the meters show the absolute levels.
 */
export function compressorOutputDb(
  inputDb: number,
  thresholdDb: number,
  ratio: number,
  kneeDb: number,
): number {
  const overshoot = inputDb - thresholdDb

  if (kneeDb > 0 && overshoot > -kneeDb / 2 && overshoot < kneeDb / 2) {
    const kneeOffset = overshoot + kneeDb / 2

    return inputDb + ((1 / ratio - 1) * kneeOffset * kneeOffset) / (2 * kneeDb)
  }

  if (overshoot <= 0) {
    return inputDb
  }

  return thresholdDb + overshoot / ratio
}

/** Points for the SVG curve, from silence to full scale. */
export function compressorCurvePoints(
  thresholdDb: number,
  ratio: number,
  kneeDb: number,
  makeupGainDb: number,
  steps = 64,
): { inputDb: number; outputDb: number }[] {
  const minDb = -60
  const maxDb = 0
  const points: { inputDb: number; outputDb: number }[] = []

  for (let step = 0; step <= steps; step += 1) {
    const inputDb = minDb + ((maxDb - minDb) * step) / steps
    const outputDb = compressorOutputDb(inputDb, thresholdDb, ratio, kneeDb) + makeupGainDb

    points.push({ inputDb, outputDb: Math.min(maxDb, outputDb) })
  }

  return points
}

export type DynamicsChain = {
  close: () => Promise<void>
  context: AudioContext
  outputTrack: MediaStreamTrack
  readMeter: () => DynamicsMeter
  update: (settings: DynamicsSettings) => void
}

/**
 * Builds the chain around an already-open microphone track and returns the
 * processed track to publish in its place.
 *
 * Throws if the worklet cannot be loaded, so the caller can fall back to the
 * raw microphone track rather than publishing silence.
 */
export async function createDynamicsChain(
  inputTrack: MediaStreamTrack,
  settings: DynamicsSettings,
): Promise<DynamicsChain> {
  // 48 kHz matches Opus, so nothing resamples on the way out.
  const context = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 })

  if (context.state === 'suspended') {
    await context.resume()
  }

  await context.audioWorklet.addModule(GATE_WORKLET_URL)

  const source = context.createMediaStreamSource(new MediaStream([inputTrack]))

  // Rumble, handling noise and desk thumps live below speech. Removing them
  // before the compressor stops the compressor ducking the voice for a bump.
  const highpass = context.createBiquadFilter()
  highpass.type = 'highpass'
  highpass.frequency.value = 80
  highpass.Q.value = 0.707

  const gate = new AudioWorkletNode(context, 'ablaut-gate', {
    channelCount: 1,
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
  })

  const compressor = context.createDynamicsCompressor()
  const makeup = context.createGain()

  // Measures what actually leaves the chain. The compressor's own hidden
  // makeup gain means the operator cannot infer the output level from the
  // sliders, so it has to be shown.
  const analyser = context.createAnalyser()
  analyser.fftSize = 1024

  const destination = context.createMediaStreamDestination()
  const sampleWindow = new Float32Array(analyser.fftSize)

  let gateState = { gateInputDb: -100, gateOpen: false }

  gate.port.onmessage = (event: MessageEvent) => {
    const data = event.data as { gainDb: number; inputDb: number; open: boolean }

    gateState = { gateInputDb: data.inputDb, gateOpen: data.open }
  }

  source.connect(highpass)
  highpass.connect(gate)
  gate.connect(compressor)
  compressor.connect(makeup)
  makeup.connect(analyser)
  analyser.connect(destination)

  function update(next: DynamicsSettings) {
    const now = context.currentTime

    // Ramp rather than jump, so adjusting a slider while live does not click.
    const ramp = (param: AudioParam, value: number) => {
      param.setTargetAtTime(value, now, 0.02)
    }

    highpass.frequency.setTargetAtTime(next.highpassEnabled ? 80 : 10, now, 0.02)

    const gateParams = gate.parameters
    const setGate = (name: string, value: number) => {
      const param = gateParams.get(name)

      if (param) {
        param.setValueAtTime(value, now)
      }
    }

    setGate('enabled', next.gateEnabled ? 1 : 0)
    setGate('threshold', next.gateThreshold)
    setGate('hold', next.gateHold)
    setGate('release', next.gateRelease)
    setGate('range', next.gateRange)

    if (next.compressorEnabled) {
      ramp(compressor.threshold, next.compressorThreshold)
      ramp(compressor.knee, next.compressorKnee)
      ramp(compressor.ratio, next.compressorRatio)
      ramp(compressor.attack, next.compressorAttack)
      ramp(compressor.release, next.compressorRelease)
      ramp(makeup.gain, Math.pow(10, next.makeupGain / 20))
    } else {
      // Ratio 1 is a true bypass, and the threshold is pushed out of the way.
      ramp(compressor.threshold, 0)
      ramp(compressor.knee, 0)
      ramp(compressor.ratio, 1)
      ramp(makeup.gain, 1)
    }
  }

  update(settings)

  return {
    close: async () => {
      gate.port.onmessage = null
      source.disconnect()
      highpass.disconnect()
      gate.disconnect()
      compressor.disconnect()
      makeup.disconnect()
      analyser.disconnect()
      await context.close()
    },
    context,
    outputTrack: destination.stream.getAudioTracks()[0],
    readMeter: () => {
      analyser.getFloatTimeDomainData(sampleWindow)

      let peak = 0

      for (let index = 0; index < sampleWindow.length; index += 1) {
        const magnitude = Math.abs(sampleWindow[index])

        if (magnitude > peak) {
          peak = magnitude
        }
      }

      return {
        compressorReductionDb: compressor.reduction,
        gateInputDb: gateState.gateInputDb,
        gateOpen: gateState.gateOpen,
        outputClipping: peak >= 0.99,
        outputDb: peak <= 0 ? -100 : 20 * Math.log10(peak),
      }
    },
    update,
  }
}
