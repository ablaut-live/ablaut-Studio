'use client'

import { useId } from 'react'

import { AudioEffectToggle } from '@/components/AudioEffectToggle'
import { Hint } from '@/components/FormFields'
import {
  compressorCurvePoints,
  DYNAMICS_PRESETS,
  type DynamicsMeter,
  type DynamicsPresetName,
  type DynamicsSettings,
} from '@/lib/speaker-dynamics'

type SpeakerDynamicsControlsProps = {
  meter: DynamicsMeter | null
  onChange: (settings: DynamicsSettings) => void
  settings: DynamicsSettings
}

type SliderProps = {
  format: (value: number) => string
  label: string
  max: number
  min: number
  onChange: (value: number) => void
  step: number
  value: number
}

function Slider({ format, label, max, min, onChange, step, value }: SliderProps) {
  const id = useId()

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <label className="text-xs font-medium" htmlFor={id} style={{ color: 'var(--us-text)' }}>
          {label}
        </label>
        <span className="text-xs tabular-nums" style={{ color: 'var(--us-muted)' }}>
          {format(value)}
        </span>
      </div>
      <input
        className="us-range"
        id={id}
        max={max}
        min={min}
        onChange={(event) => onChange(Number(event.target.value))}
        step={step}
        type="range"
        value={value}
      />
    </div>
  )
}

/** Maps a decibel reading onto a 0-100 bar, floored at -60 dB. */
function meterPercent(db: number, floor = -60) {
  if (!Number.isFinite(db)) {
    return 0
  }

  const clamped = Math.max(floor, Math.min(0, db))

  return ((clamped - floor) / -floor) * 100
}

function CompressorCurve({ settings }: { settings: DynamicsSettings }) {
  const width = 150
  const height = 150
  const minDb = -60

  const points = compressorCurvePoints(
    settings.compressorThreshold,
    settings.compressorRatio,
    settings.compressorKnee,
    settings.makeupGain,
  )

  const toX = (db: number) => ((db - minDb) / -minDb) * width
  const toY = (db: number) => height - ((db - minDb) / -minDb) * height

  const path = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${toX(point.inputDb).toFixed(1)},${toY(point.outputDb).toFixed(1)}`)
    .join(' ')

  const thresholdX = toX(settings.compressorThreshold)

  return (
    <figure className="m-0">
      <svg
        aria-label={`Compression curve: threshold ${settings.compressorThreshold} decibels, ratio ${settings.compressorRatio} to 1, knee ${settings.compressorKnee} decibels`}
        className="block w-full"
        role="img"
        viewBox={`0 0 ${width} ${height}`}
      >
        <rect fill="var(--us-card)" height={height} stroke="var(--us-border)" width={width} x="0" y="0" />
        {/* 1:1 reference, so the departure from it is the compression. */}
        <line
          stroke="var(--us-border-strong)"
          strokeDasharray="3 3"
          x1="0"
          x2={width}
          y1={height}
          y2="0"
        />
        <line
          stroke="var(--us-blue)"
          strokeDasharray="2 3"
          x1={thresholdX}
          x2={thresholdX}
          y1="0"
          y2={height}
        />
        <path d={path} fill="none" stroke="var(--us-green)" strokeWidth="2" />
      </svg>
      <figcaption className="mt-1 text-xs leading-5" style={{ color: 'var(--us-muted)' }}>
        Quiet to loud, left to right. The dotted diagonal is no change; where the green line bends away from it,
        the compressor is working. The blue line is the threshold.
      </figcaption>
    </figure>
  )
}

export function SpeakerDynamicsControls({ meter, onChange, settings }: SpeakerDynamicsControlsProps) {
  function patch(changes: Partial<DynamicsSettings>) {
    onChange({ ...settings, ...changes })
  }

  function applyPreset(name: DynamicsPresetName) {
    onChange({ ...DYNAMICS_PRESETS[name].settings })
  }

  const reduction = meter ? Math.abs(meter.compressorReductionDb) : 0

  return (
    <div className="space-y-3">
      <div>
        <p className="inline-flex items-center gap-1.5 text-sm font-semibold" style={{ color: 'var(--us-text)' }}>
          Microphone dynamics
          <Hint text="For a plain microphone with no mixing desk in front of it. Safe to adjust while publishing." />
        </p>
        <p className="mt-1 text-xs leading-5" style={{ color: 'var(--us-muted)' }}>
          Evens out a speaker who moves around, and quietens the room between sentences. Leave off when the audio
          already comes from a mixing desk.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {(Object.keys(DYNAMICS_PRESETS) as DynamicsPresetName[]).map((name) => (
          <button
            className="us-button-secondary px-3 py-2 text-xs font-medium"
            key={name}
            onClick={() => applyPreset(name)}
            title={DYNAMICS_PRESETS[name].description}
            type="button"
          >
            {DYNAMICS_PRESETS[name].label}
          </button>
        ))}
      </div>

      <AudioEffectToggle
        checked={settings.compressorEnabled}
        hint="Brings quiet and loud speech closer together"
        label="Compressor"
        onChange={(checked) => patch({ compressorEnabled: checked })}
        tone="green"
      />

      {settings.compressorEnabled ? (
        <div className="space-y-3 border-l pl-3" style={{ borderColor: 'var(--us-border)' }}>
          <div className="grid gap-3 md:grid-cols-12">
            <div className="space-y-3 md:col-span-7">
              <Slider
                format={(value) => `${value.toFixed(0)} dB`}
                label="Threshold"
                max={-6}
                min={-60}
                onChange={(value) => patch({ compressorThreshold: value })}
                step={1}
                value={settings.compressorThreshold}
              />
              <Slider
                format={(value) => `${value.toFixed(1)}:1`}
                label="Ratio"
                max={12}
                min={1}
                onChange={(value) => patch({ compressorRatio: value })}
                step={0.5}
                value={settings.compressorRatio}
              />
              <Slider
                format={(value) => `${value.toFixed(0)} dB`}
                label="Knee"
                max={40}
                min={0}
                onChange={(value) => patch({ compressorKnee: value })}
                step={1}
                value={settings.compressorKnee}
              />
              <Slider
                format={(value) => `${(value * 1000).toFixed(0)} ms`}
                label="Attack"
                max={0.1}
                min={0.001}
                onChange={(value) => patch({ compressorAttack: value })}
                step={0.001}
                value={settings.compressorAttack}
              />
              <Slider
                format={(value) => `${(value * 1000).toFixed(0)} ms`}
                label="Release"
                max={1}
                min={0.05}
                onChange={(value) => patch({ compressorRelease: value })}
                step={0.01}
                value={settings.compressorRelease}
              />
              <Slider
                format={(value) => `${value > 0 ? '+' : ''}${value.toFixed(0)} dB`}
                label="Extra output gain"
                max={12}
                min={0}
                onChange={(value) => patch({ makeupGain: value })}
                step={1}
                value={settings.makeupGain}
              />
            </div>
            <div className="md:col-span-5">
              <CompressorCurve settings={settings} />
            </div>
          </div>

          <div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-medium" style={{ color: 'var(--us-text)' }}>
                Gain reduction
              </span>
              <span className="text-xs tabular-nums" style={{ color: 'var(--us-muted)' }}>
                {meter ? `${reduction.toFixed(1)} dB` : 'while publishing'}
              </span>
            </div>
            <div className="us-meter mt-1">
              <div
                className="us-meter__fill us-meter__fill--blue"
                style={{ width: `${Math.min(100, (reduction / 20) * 100)}%` }}
              />
            </div>
            <p className="mt-1 text-xs leading-5" style={{ color: 'var(--us-muted)' }}>
              A few decibels on the loudest words is right. Constant heavy reduction means the threshold is too low.
            </p>
          </div>
        </div>
      ) : null}

      <AudioEffectToggle
        checked={settings.gateEnabled}
        hint="Quietens the room between sentences"
        label="Noise gate"
        onChange={(checked) => patch({ gateEnabled: checked })}
        tone="blue"
      />

      {settings.gateEnabled ? (
        <div className="space-y-3 border-l pl-3" style={{ borderColor: 'var(--us-border)' }}>
          <Slider
            format={(value) => `${value.toFixed(0)} dB`}
            label="Threshold"
            max={-20}
            min={-70}
            onChange={(value) => patch({ gateThreshold: value })}
            step={1}
            value={settings.gateThreshold}
          />
          <Slider
            format={(value) => `${(value * 1000).toFixed(0)} ms`}
            label="Hold"
            max={0.5}
            min={0}
            onChange={(value) => patch({ gateHold: value })}
            step={0.01}
            value={settings.gateHold}
          />
          <Slider
            format={(value) => `${(value * 1000).toFixed(0)} ms`}
            label="Release"
            max={1}
            min={0.05}
            onChange={(value) => patch({ gateRelease: value })}
            step={0.01}
            value={settings.gateRelease}
          />
          <Slider
            format={(value) => `${value.toFixed(0)} dB`}
            label="Depth"
            max={60}
            min={0}
            onChange={(value) => patch({ gateRange: value })}
            step={1}
            value={settings.gateRange}
          />
          <p className="text-xs leading-5" style={{ color: 'var(--us-muted)' }}>
            Attack is fixed at 1 ms, fast enough that no word loses its first sound and slow enough not to click.
            Hold is what stops the gate chopping the quiet end of a word, so raise that before lowering the
            threshold. Depth dips the room rather than muting it, which keeps translators from mistaking a quiet
            moment for a dropped connection.
          </p>
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-medium" style={{ color: 'var(--us-text)' }}>
                Microphone level
              </span>
              <span className={`us-chip ${meter?.gateOpen ? 'us-chip-active' : 'us-chip-muted'}`}>
                {meter ? (meter.gateOpen ? 'Open' : 'Closed') : 'While publishing'}
              </span>
            </div>
            <div className="us-meter mt-1">
              <div
                className="us-meter__fill"
                style={{ width: `${meterPercent(meter?.gateInputDb ?? -100)}%` }}
              />
            </div>
            <p className="mt-1 text-xs leading-5" style={{ color: 'var(--us-muted)' }}>
              Set the threshold between the room on its own and the speaker talking: watch this while nobody speaks,
              then while they do.
            </p>
          </div>
        </div>
      ) : null}

      {settings.compressorEnabled || settings.gateEnabled ? (
        <div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-medium" style={{ color: 'var(--us-text)' }}>
              Output level
            </span>
            <span
              className="text-xs tabular-nums"
              style={{ color: meter?.outputClipping ? 'var(--us-danger)' : 'var(--us-muted)' }}
            >
              {meter ? `${meter.outputDb.toFixed(0)} dB${meter.outputClipping ? ' — clipping' : ''}` : 'while publishing'}
            </span>
          </div>
          <div className="us-meter mt-1">
            <div
              className={`us-meter__fill${meter?.outputClipping ? ' us-meter__fill--danger' : meter && meter.outputDb > -6 ? ' us-meter__fill--warning' : ''}`}
              style={{ width: `${meterPercent(meter?.outputDb ?? -100)}%` }}
            />
          </div>
          <p className="mt-1 text-xs leading-5" style={{ color: 'var(--us-muted)' }}>
            Aim for peaks around -6 dB. The browser adds some output gain of its own, so turn extra output gain up
            only if this meter still sits low.
          </p>
        </div>
      ) : null}
    </div>
  )
}
