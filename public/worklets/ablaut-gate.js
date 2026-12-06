/**
 * ablaut noise gate — AudioWorkletProcessor.
 *
 * The Web Audio API has a compressor but no gate, so this fills the gap for
 * speakers on a plain microphone with no console in front of it. It runs on the
 * audio thread, so it never stutters when the main thread is busy.
 *
 * Design notes, because the defaults here matter more than the range of the
 * sliders:
 *
 * - Hysteresis. The gate opens at `threshold` but does not close until the
 *   signal falls `hysteresis` dB below it. Without this the gate chatters on
 *   every word boundary, which is far more distracting than the room noise it
 *   was meant to remove.
 * - Hold. After the signal drops the gate stays open for `hold` seconds. This,
 *   not a fast attack, is what stops a gate chopping the quiet tail of a word.
 * - Range, not silence. A closed gate attenuates by `range` dB rather than
 *   muting. Room tone dipping by 25 dB sounds natural; room tone vanishing
 *   entirely sounds like a dropped connection, and a translator listening for
 *   trouble cannot tell it from one.
 * - Attack is capped below. A truly instantaneous attack clicks, because the
 *   gain jumps discontinuously. One millisecond is inaudibly fast and clean.
 *
 * Envelope detection is peak-with-decay rather than RMS: speech onsets matter
 * more here than average level.
 */

const MIN_ATTACK_SECONDS = 0.001
const SILENCE_FLOOR_DB = -100

// How fast the level detector falls. Short enough to notice the end of a
// sentence promptly, long enough to ride through the gaps inside a word.
const DETECTOR_DECAY_SECONDS = 0.03

// Time constant for a one-pole smoother that reaches ~63% in `seconds`.
function coefficient(seconds, sampleRate) {
  if (seconds <= 0) {
    return 0
  }

  return Math.exp(-1 / (seconds * sampleRate))
}

function toDecibels(magnitude) {
  if (magnitude <= 0) {
    return SILENCE_FLOOR_DB
  }

  return 20 * Math.log10(magnitude)
}

class AblautGateProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { automationRate: 'k-rate', defaultValue: -45, maxValue: 0, minValue: -80, name: 'threshold' },
      { automationRate: 'k-rate', defaultValue: 0.001, maxValue: 0.05, minValue: 0.0005, name: 'attack' },
      { automationRate: 'k-rate', defaultValue: 0.15, maxValue: 1, minValue: 0, name: 'hold' },
      { automationRate: 'k-rate', defaultValue: 0.25, maxValue: 2, minValue: 0.01, name: 'release' },
      { automationRate: 'k-rate', defaultValue: 25, maxValue: 60, minValue: 0, name: 'range' },
      { automationRate: 'k-rate', defaultValue: 4, maxValue: 20, minValue: 0, name: 'hysteresis' },
      { automationRate: 'k-rate', defaultValue: 1, maxValue: 1, minValue: 0, name: 'enabled' },
    ]
  }

  constructor() {
    super()

    // Envelope follower state, in linear magnitude.
    this.envelope = 0

    // Current gain applied, 0..1, smoothed towards the target.
    this.gain = 1

    this.holdRemaining = 0
    this.open = false
    this.quantaSinceReport = 0
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0]
    const output = outputs[0]

    if (!input || input.length === 0) {
      // No input connected yet; keep the processor alive.
      return true
    }

    const enabled = parameters.enabled[0] >= 0.5
    const thresholdDb = parameters.threshold[0]
    const attackSeconds = Math.max(MIN_ATTACK_SECONDS, parameters.attack[0])
    const holdSeconds = parameters.hold[0]
    const releaseSeconds = parameters.release[0]
    const rangeDb = parameters.range[0]
    const hysteresisDb = parameters.hysteresis[0]

    const closedGain = enabled ? Math.pow(10, -rangeDb / 20) : 1
    const openThresholdDb = thresholdDb
    const closeThresholdDb = thresholdDb - hysteresisDb

    const attackCoefficient = coefficient(attackSeconds, sampleRate)
    const releaseCoefficient = coefficient(releaseSeconds, sampleRate)

    // The detector decays on its own short time constant, deliberately NOT the
    // gate's release. Tying the two together makes the detector crawl down from
    // speech level for as long as the release is set, so the gate cannot decide
    // to close until long after the speaker has stopped — with a 250 ms release
    // it took over a second to notice silence, which is forever in a service.
    // The release still governs how the gain falls once the decision is made.
    const envelopeDecay = coefficient(DETECTOR_DECAY_SECONDS, sampleRate)

    const frames = input[0].length
    const holdFrames = holdSeconds * sampleRate

    for (let frame = 0; frame < frames; frame += 1) {
      // Peak across channels, so a stereo source does not half-open the gate.
      let peak = 0

      for (let channel = 0; channel < input.length; channel += 1) {
        const magnitude = Math.abs(input[channel][frame])

        if (magnitude > peak) {
          peak = magnitude
        }
      }

      if (peak > this.envelope) {
        this.envelope = peak
      } else {
        this.envelope = peak + envelopeDecay * (this.envelope - peak)
      }

      const envelopeDb = toDecibels(this.envelope)

      if (this.open) {
        if (envelopeDb < closeThresholdDb) {
          if (this.holdRemaining > 0) {
            this.holdRemaining -= 1
          } else {
            this.open = false
          }
        } else {
          this.holdRemaining = holdFrames
        }
      } else if (envelopeDb >= openThresholdDb) {
        this.open = true
        this.holdRemaining = holdFrames
      }

      const targetGain = enabled ? (this.open ? 1 : closedGain) : 1
      const smoothing = targetGain > this.gain ? attackCoefficient : releaseCoefficient

      this.gain = targetGain + smoothing * (this.gain - targetGain)

      for (let channel = 0; channel < output.length; channel += 1) {
        const inputChannel = input[Math.min(channel, input.length - 1)]
        output[channel][frame] = inputChannel[frame] * this.gain
      }
    }

    // Report roughly every 20 ms. The meter does not need every quantum, and
    // posting per quantum floods the main thread.
    this.quantaSinceReport += 1

    if (this.quantaSinceReport >= 8) {
      this.quantaSinceReport = 0
      this.port.postMessage({
        gainDb: toDecibels(this.gain),
        inputDb: toDecibels(this.envelope),
        open: this.open,
      })
    }

    return true
  }
}

registerProcessor('ablaut-gate', AblautGateProcessor)
