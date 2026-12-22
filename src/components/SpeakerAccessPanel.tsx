'use client'

import { LocalAudioTrack, Room, RoomEvent, Track } from 'livekit-client'
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react'

import { AudioEffectToggle } from '@/components/AudioEffectToggle'
import { Field, Hint } from '@/components/FormFields'
import { SettingsPanel } from '@/components/SettingsPanel'
import { SpeakerDynamicsControls } from '@/components/SpeakerDynamicsControls'
import {
  createDynamicsChain,
  DEFAULT_DYNAMICS,
  type DynamicsChain,
  type DynamicsMeter,
  type DynamicsSettings,
} from '@/lib/speaker-dynamics'
import {
  type AudioDelay,
  clampAudioDelay,
  createAudioDelay,
  loadAudioDelay,
  MAX_AUDIO_DELAY_MS,
  saveAudioDelay,
} from '@/lib/speaker-av-sync'
import {
  describeCaptureError,
  describeDeviceMatch,
  devicePresetsAvailable,
  loadDevicePreset,
  resolveDevice,
  saveDevicePreset,
  sortCamerasForMixer,
  videoConstraints,
} from '@/lib/speaker-devices'

type SpeakerAccessPanelProps = {
  audioQualityDefaults?: AudioQualityControls
  channelSlug: string
  eventSlug: string
  hasAccess: boolean
  passwordRequired: boolean
  videoEnabled?: boolean
}

type AudioQualityControls = {
  autoGainControl: boolean
  echoCancellation: boolean
  noiseSuppression: boolean
}

type SpeakerTokenResponse = {
  error?: string
  token: string
  url: string
}

type PublishState = 'idle' | 'loading-devices' | 'connecting' | 'publishing' | 'error'

/**
 * Silence detection misjudges a programme mix and can clip the first syllable
 * after a pause, which is exactly when a translator is listening hardest.
 * RED is cheap packet-loss redundancy, worth it on a long-haul connection.
 */
const audioPublishOptions = {
  dtx: false,
  name: 'speaker-microphone',
  red: true,
}

/**
 * The translator is reading lips: sacrifice detail before frame rate, and use
 * H.264 so every translator laptop decodes in hardware. Simulcast lets a poor
 * connection drop resolution instead of freezing.
 */
const videoPublishOptions = {
  degradationPreference: 'maintain-framerate' as RTCDegradationPreference,
  name: 'speaker-camera',
  simulcast: true,
  videoCodec: 'h264' as const,
  videoEncoding: {
    maxBitrate: 2_500_000,
    maxFramerate: 25,
  },
}

export function SpeakerAccessPanel({
  audioQualityDefaults,
  channelSlug,
  eventSlug,
  hasAccess: initialHasAccess,
  passwordRequired,
  videoEnabled = false,
}: SpeakerAccessPanelProps) {
  const dynamicsRef = useRef<DynamicsChain | null>(null)
  const audioDelayRef = useRef<AudioDelay | null>(null)
  const [audioDelayMs, setAudioDelayMs] = useState(0)
  const microphoneRef = useRef<MediaStreamTrack | null>(null)
  const roomRef = useRef<Room | null>(null)
  const wakeLockRef = useRef<WakeLockSentinel | null>(null)
  const [dynamics, setDynamics] = useState<DynamicsSettings>(DEFAULT_DYNAMICS)
  const [dynamicsMeter, setDynamicsMeter] = useState<DynamicsMeter | null>(null)
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([])
  const [deviceNotices, setDeviceNotices] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [hasAccess, setHasAccess] = useState(initialHasAccess || !passwordRequired)
  const [loading, setLoading] = useState(false)
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([])
  const [presetsUsable, setPresetsUsable] = useState(true)
  const [publishMessage, setPublishMessage] = useState<string | null>(null)
  const [publishState, setPublishState] = useState<PublishState>('idle')
  const [password, setPassword] = useState('')
  const [selectedCameraID, setSelectedCameraID] = useState('')
  const [selectedDeviceID, setSelectedDeviceID] = useState('')
  const [dynamicsError, setDynamicsError] = useState<string | null>(null)
  const [videoPublishError, setVideoPublishError] = useState<string | null>(null)
  const [audioQuality, setAudioQuality] = useState<AudioQualityControls>({
    autoGainControl: audioQualityDefaults?.autoGainControl ?? false,
    echoCancellation: audioQualityDefaults?.echoCancellation ?? false,
    noiseSuppression: audioQualityDefaults?.noiseSuppression ?? false,
  })

  const busy = publishState === 'connecting' || publishState === 'publishing'

  const audioConstraints = useCallback((deviceID?: string): MediaTrackConstraints => {
    return {
      autoGainControl: audioQuality.autoGainControl,
      channelCount: 1,
      deviceId: deviceID ? { exact: deviceID } : undefined,
      echoCancellation: audioQuality.echoCancellation,
      noiseSuppression: audioQuality.noiseSuppression,
      sampleRate: 48000,
    }
  }, [audioQuality])

  const dynamicsActive = dynamics.compressorEnabled || dynamics.gateEnabled

  function updateAudioQuality(key: keyof AudioQualityControls, value: boolean) {
    setAudioQuality((current) => ({
      ...current,
      [key]: value,
    }))
  }

  /**
   * Parameters go to the live chain immediately, so the operator can set the
   * threshold while the speaker is actually talking. Nothing here needs a
   * republish, unlike the capture-level toggles below.
   *
   * Turning the compressor on turns auto gain control off. Two automatic gain
   * stages fight each other, and the browser's is the one you cannot see.
   */
  function updateDynamics(next: DynamicsSettings) {
    setDynamics(next)
    dynamicsRef.current?.update(next)

    if (next.compressorEnabled && audioQuality.autoGainControl) {
      setAudioQuality((current) => ({ ...current, autoGainControl: false }))
    }
  }

  useEffect(() => {
    setAudioDelayMs(loadAudioDelay(eventSlug, channelSlug))
  }, [eventSlug, channelSlug])

  /**
   * Closes the processing and the microphone behind it. LiveKit only stops the
   * track it published, which is the processed one, so without this the
   * browser would keep the microphone open after publishing stops.
   */
  const releaseMicrophone = useCallback(() => {
    void dynamicsRef.current?.close()
    dynamicsRef.current = null
    void audioDelayRef.current?.close()
    audioDelayRef.current = null
    microphoneRef.current?.stop()
    microphoneRef.current = null
  }, [])

  /** Applies at once while publishing, so it can be set by eye. */
  function updateAudioDelay(ms: number) {
    const next = clampAudioDelay(ms)
    setAudioDelayMs(next)
    audioDelayRef.current?.setDelay(next)
    saveAudioDelay(eventSlug, channelSlug, next)
  }

  useEffect(() => {
    return () => {
      roomRef.current?.disconnect()
      roomRef.current = null
      releaseMicrophone()
      void wakeLockRef.current?.release()
      wakeLockRef.current = null
    }
  }, [releaseMicrophone])

  // Meters only run while something is being processed. Ten frames a second is
  // enough to set a threshold by and costs nothing.
  useEffect(() => {
    if (publishState !== 'publishing' || !dynamicsRef.current) {
      return
    }

    const timer = window.setInterval(() => {
      const reading = dynamicsRef.current?.readMeter()

      if (reading) {
        setDynamicsMeter(reading)
      }
    }, 100)

    return () => {
      window.clearInterval(timer)
    }
  }, [publishState])

  /**
   * Restore the remembered selection, but never publish on its own: the
   * operator presses go-live, so an open tab is never accidentally on air.
   */
  const restorePreset = useCallback(
    (availableMicrophones: MediaDeviceInfo[], availableCameras: MediaDeviceInfo[]) => {
      const preset = loadDevicePreset(eventSlug, channelSlug)

      if (!preset) {
        return [] as string[]
      }

      const notices: string[] = []

      const micMatch = resolveDevice(preset.micId, preset.micLabel, availableMicrophones)

      if (micMatch.status !== 'none' && micMatch.status !== 'missing') {
        setSelectedDeviceID(micMatch.device.deviceId)
      }

      const micNotice = describeDeviceMatch(micMatch, 'microphone')

      if (micNotice) {
        notices.push(micNotice)
      }

      if (videoEnabled) {
        const cameraMatch = resolveDevice(preset.camId, preset.camLabel, availableCameras)

        if (cameraMatch.status !== 'none' && cameraMatch.status !== 'missing') {
          setSelectedCameraID(cameraMatch.device.deviceId)
        }

        const cameraNotice = describeDeviceMatch(cameraMatch, 'camera')

        if (cameraNotice) {
          notices.push(cameraNotice)
        }
      }

      return notices
    },
    [channelSlug, eventSlug, videoEnabled],
  )

  const loadDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      setPublishState('error')
      setPublishMessage('This browser does not expose device selection.')
      return
    }

    setPublishState('loading-devices')
    setPublishMessage(videoEnabled ? 'Loading microphones and cameras...' : 'Loading microphones...')

    // Audio and video permission are requested separately and on purpose. Asked
    // for together, a camera that will not open takes the whole call down with
    // it, so no microphones are enumerated either and the page cannot publish
    // audio — worse than having no camera at all.
    const cameraNotices: string[] = []

    try {
      const audioStream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints(),
      })
      for (const track of audioStream.getTracks()) {
        track.stop()
      }
    } catch (audioError) {
      console.error('Unable to open the microphone', audioError)
      setPublishState('error')
      setPublishMessage(describeCaptureError(audioError, 'microphone'))
      return
    }

    let cameraUsable = videoEnabled

    if (videoEnabled) {
      try {
        const videoStream = await navigator.mediaDevices.getUserMedia({ video: true })
        for (const track of videoStream.getTracks()) {
          track.stop()
        }
      } catch (videoError) {
        console.error('Unable to open the camera', videoError)
        cameraUsable = false
        cameraNotices.push(describeCaptureError(videoError, 'camera'))
      }
    }

    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      const audioInputs = devices.filter((device) => device.kind === 'audioinput')
      const videoInputs = cameraUsable
        ? sortCamerasForMixer(devices.filter((device) => device.kind === 'videoinput'))
        : []

      setMicrophones(audioInputs)
      setCameras(videoInputs)
      setSelectedDeviceID((current) => current || audioInputs[0]?.deviceId || '')
      setSelectedCameraID((current) => current || videoInputs[0]?.deviceId || '')

      const usable = devicePresetsAvailable()
      setPresetsUsable(usable)

      const notices = usable
        ? restorePreset(audioInputs, videoInputs)
        : ['Saved device choices are unavailable in this window, so the list starts from scratch each time.']

      setDeviceNotices([...cameraNotices, ...notices])
      setPublishState('idle')
      setPublishMessage(
        audioInputs.length === 0
          ? 'No microphone was found.'
          : videoEnabled && !cameraUsable
            ? 'Audio is ready. The camera could not be opened, so this channel will publish sound only.'
            : videoEnabled
              ? 'Choose a microphone and camera, then start publishing.'
              : 'Choose a microphone, then start publishing.',
      )
    } catch (loadError) {
      console.error('Unable to list capture devices', loadError)
      setPublishState('error')
      setPublishMessage('This browser would not list the capture devices.')
    }
  }, [audioConstraints, restorePreset, videoEnabled])

  useEffect(() => {
    if (!passwordRequired && initialHasAccess) {
      void fetch('/api/speaker/verify-password', {
        body: JSON.stringify({
          channelSlug,
          eventSlug,
          password: '',
        }),
        headers: {
          'Content-Type': 'application/json',
        },
        method: 'POST',
      })
    }
  }, [channelSlug, eventSlug, initialHasAccess, passwordRequired])

  useEffect(() => {
    if (hasAccess) {
      void loadDevices()
    }
  }, [hasAccess, loadDevices])

  /**
   * vMix virtual devices disappear and come back when vMix restarts. Re-read
   * the list so the feed can recover instead of ending quietly.
   */
  useEffect(() => {
    if (!hasAccess || !navigator.mediaDevices?.addEventListener) {
      return
    }

    const handler = () => {
      if (publishState === 'publishing') {
        return
      }

      void loadDevices()
    }

    navigator.mediaDevices.addEventListener('devicechange', handler)

    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', handler)
    }
  }, [hasAccess, loadDevices, publishState])

  function rememberSelection(micID: string, cameraID: string) {
    if (!presetsUsable) {
      return
    }

    saveDevicePreset(eventSlug, channelSlug, {
      cam: cameras.find((device) => device.deviceId === cameraID) ?? null,
      mic: microphones.find((device) => device.deviceId === micID) ?? null,
    })
  }

  function chooseMicrophone(deviceID: string) {
    setSelectedDeviceID(deviceID)
    rememberSelection(deviceID, selectedCameraID)
  }

  function chooseCamera(deviceID: string) {
    setSelectedCameraID(deviceID)
    rememberSelection(selectedDeviceID, deviceID)
  }

  /**
   * A backgrounded tab is fine: Chrome does not throttle an active WebRTC
   * session behind another window. Sleep and screen lock do cut capture.
   */
  async function holdWakeLock() {
    if (!('wakeLock' in navigator)) {
      return
    }

    try {
      wakeLockRef.current = await navigator.wakeLock.request('screen')
    } catch {
      // The on-air indicator is the real safeguard; carry on without the lock.
    }
  }

  async function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setLoading(true)

    const response = await fetch('/api/speaker/verify-password', {
      body: JSON.stringify({
        channelSlug,
        eventSlug,
        password,
      }),
      headers: {
        'Content-Type': 'application/json',
      },
      method: 'POST',
    })

    setLoading(false)

    if (!response.ok) {
      setError('That speaker password did not work. Check it and try again.')
      return
    }

    setHasAccess(true)
    setPassword('')
  }

  async function startPublishing() {
    if (!selectedDeviceID) {
      setPublishState('error')
      setPublishMessage('Select a microphone before publishing.')
      return
    }

    setDynamicsError(null)
    setVideoPublishError(null)
    setPublishState('connecting')
    setPublishMessage('Requesting speaker token...')

    const response = await fetch('/api/livekit/speaker-token', {
      body: JSON.stringify({
        channelSlug,
        eventSlug,
      }),
      headers: {
        'Content-Type': 'application/json',
      },
      method: 'POST',
    })

    const tokenResponse = (await response.json().catch(() => null)) as SpeakerTokenResponse | null

    if (!response.ok || !tokenResponse?.token || !tokenResponse.url) {
      setPublishState('error')
      setPublishMessage(tokenResponse?.error ?? 'Unable to get a speaker token for this channel.')
      return
    }

    const { token, url } = tokenResponse

    try {
      roomRef.current?.disconnect()
      releaseMicrophone()

      const room = new Room({
        audioCaptureDefaults: audioConstraints(),
      })
      roomRef.current = room

      room.on(RoomEvent.Disconnected, () => {
        // Not when a newer session has already taken over.
        if (roomRef.current === room) {
          releaseMicrophone()
        }

        setPublishState('idle')
        setPublishMessage('Disconnected from the speaker channel.')
      })

      await room.connect(url, token, {
        autoSubscribe: true,
      })

      // Audio first, and on its own publish: if the camera fails, translation
      // must still go out.
      //
      // The microphone is opened here, rather than by setMicrophoneEnabled,
      // when its signal has to pass through the gate and compressor or, on a
      // video channel, through the delay that keeps it in step with the
      // picture. Publishing the result with source Microphone keeps the rest
      // of the app working as before.
      if (dynamicsActive || videoEnabled) {
        const captureStream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints(selectedDeviceID),
        })
        let track = captureStream.getAudioTracks()[0]
        microphoneRef.current = track

        if (dynamicsActive) {
          try {
            const chain = await createDynamicsChain(track, dynamics)
            dynamicsRef.current = chain
            track = chain.outputTrack
          } catch (chainError) {
            // Never publish silence because the processing failed. Fall back
            // to the plain microphone and say so.
            console.error('Dynamics chain failed, publishing the raw microphone', chainError)
            await dynamicsRef.current?.close()
            dynamicsRef.current = null
            setDynamicsError('Compressor and gate could not start, so the microphone is publishing unprocessed.')
          }
        }

        if (videoEnabled) {
          try {
            const delayLine = await createAudioDelay(track, audioDelayMs)
            audioDelayRef.current = delayLine
            track = delayLine.outputTrack
          } catch (delayError) {
            // Unsynced sound beats no sound.
            console.error('Audio delay failed, publishing without it', delayError)
            audioDelayRef.current = null
          }
        }

        await room.localParticipant.publishTrack(new LocalAudioTrack(track, undefined, true), {
          ...audioPublishOptions,
          source: Track.Source.Microphone,
        })
      } else {
        await room.localParticipant.setMicrophoneEnabled(
          true,
          audioConstraints(selectedDeviceID),
          audioPublishOptions,
        )
      }

      setPublishState('publishing')
      setPublishMessage('Publishing microphone audio with the selected audio quality controls.')

      void holdWakeLock()

      if (videoEnabled && selectedCameraID) {
        try {
          await room.localParticipant.setCameraEnabled(
            true,
            videoConstraints(selectedCameraID),
            videoPublishOptions,
          )

          // Tell the encoder this is motion, not detail.
          const cameraTrack = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track

          if (cameraTrack?.mediaStreamTrack) {
            cameraTrack.mediaStreamTrack.contentHint = 'motion'
          }

          setPublishMessage('Publishing microphone audio and stage video to this channel.')
        } catch (cameraError) {
          console.error('Camera publishing failed', cameraError)
          const cameraMessage = cameraError instanceof Error ? cameraError.message : null
          setVideoPublishError(
            cameraMessage
              ? `Audio is live, but the camera failed: ${cameraMessage}`
              : 'Audio is live, but the camera failed to publish. Translators can use the audio channel.',
          )
        }
      }
    } catch (publishError) {
      console.error('Speaker publishing failed', publishError)
      const message = publishError instanceof Error ? publishError.message : null
      roomRef.current?.disconnect()
      roomRef.current = null
      releaseMicrophone()
      setPublishState('error')

      const liveKitConnectionFailed =
        message?.includes('Failed to fetch') ||
        message?.includes('signal connection') ||
        message?.includes('serverUnreachable')

      setPublishMessage(
        liveKitConnectionFailed
          ? `Cannot reach LiveKit at ${url}. If the app uses HTTPS, set LIVEKIT_URL or Settings → LiveKit public URL to your browser-reachable wss:// address and ensure ports 7880/7881 and UDP 50000-50100 are open.`
          : message
            ? `Publishing failed: ${message}`
            : 'Publishing failed. Check microphone permissions, LiveKit settings, and channel availability.',
      )
    }
  }

  function stopPublishing() {
    roomRef.current?.disconnect()
    roomRef.current = null
    releaseMicrophone()
    void wakeLockRef.current?.release()
    wakeLockRef.current = null
    setDynamicsMeter(null)
    setVideoPublishError(null)
    setPublishState('idle')
    setPublishMessage('Publishing stopped.')
  }

  if (!hasAccess) {
    return (
      <SettingsPanel hint="Unlocks this speaker page only." title="Speaker password">
        <form onSubmit={submitPassword} className="space-y-3">
          <Field label="Password">
            <input
              autoComplete="current-password"
              className="us-input"
              onChange={(event) => setPassword(event.target.value)}
              required
              type="password"
              value={password}
            />
          </Field>
          {error ? (
            <p className="text-sm" style={{ color: 'var(--us-danger)' }}>
              {error}
            </p>
          ) : null}
          <button disabled={loading} type="submit" className="us-button-primary w-full px-5 py-3 text-sm font-medium">
            {loading ? 'Checking...' : 'Unlock'}
          </button>
        </form>
      </SettingsPanel>
    )
  }

  return (
    <SettingsPanel
      hint="Echo cancellation, noise suppression and auto gain start off, to keep music and natural sound intact."
      title="Publish"
    >
      {typeof window !== 'undefined' && !window.isSecureContext ? (
        <p className="rounded-2xl border px-4 py-3 text-sm leading-6" style={{ borderColor: 'var(--us-border)', color: 'var(--us-danger)' }}>
          Microphone access requires a secure page. On this computer, open the speaker URL as{' '}
          <strong>http://localhost:3000/speak/…</strong> instead of a LAN IP address. Your phone can still listen via
          the LAN URL while you publish from localhost.
        </p>
      ) : null}
      <Field label="Microphone">
        <select
          className="us-input"
          disabled={busy}
          onChange={(event) => chooseMicrophone(event.target.value)}
          value={selectedDeviceID}
        >
          {microphones.length === 0 ? <option value="">No microphone loaded</option> : null}
          {microphones.map((device, index) => (
            <option key={device.deviceId || index} value={device.deviceId}>
              {device.label || `Microphone ${index + 1}`}
            </option>
          ))}
        </select>
      </Field>
      {videoEnabled ? (
        <Field label="Camera">
          <select
            className="us-input"
            disabled={busy}
            onChange={(event) => chooseCamera(event.target.value)}
            value={selectedCameraID}
          >
            {cameras.length === 0 ? <option value="">No camera loaded</option> : null}
            {cameras.map((device, index) => (
              <option key={device.deviceId || index} value={device.deviceId}>
                {device.label || `Camera ${index + 1}`}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      {videoEnabled ? (
        <Field
          hint="Holds the sound back so it matches the picture. Watch the listener page and raise it until lips and voice line up. Applies while publishing."
          label={`Audio delay: ${audioDelayMs} ms`}
        >
          <input
            aria-label="Audio delay in milliseconds"
            className="w-full"
            max={MAX_AUDIO_DELAY_MS}
            min={0}
            onChange={(event) => updateAudioDelay(Number(event.target.value))}
            step={10}
            type="range"
            value={audioDelayMs}
          />
        </Field>
      ) : null}
      {deviceNotices.length > 0 ? (
        <div className="space-y-1">
          {deviceNotices.map((notice) => (
            <p className="text-sm leading-6" key={notice} style={{ color: 'var(--us-danger)' }}>
              {notice}
            </p>
          ))}
        </div>
      ) : null}
      <div className="flex flex-col gap-3 sm:flex-row">
        <button
          type="button"
          className="us-button-secondary px-5 py-3 text-sm font-medium"
          disabled={publishState === 'loading-devices' || busy}
          onClick={loadDevices}
        >
          {videoEnabled ? 'Refresh devices' : 'Refresh microphones'}
        </button>
        {publishState === 'publishing' ? (
          <button type="button" className="us-button-primary px-5 py-3 text-sm font-medium" onClick={stopPublishing}>
            Stop publishing
          </button>
        ) : (
          <button
            type="button"
            className="us-button-primary px-5 py-3 text-sm font-medium"
            disabled={publishState === 'loading-devices' || publishState === 'connecting'}
            onClick={startPublishing}
          >
            {publishState === 'connecting'
              ? 'Starting...'
              : videoEnabled && cameras.length > 0
                ? 'Start publishing audio and video'
                : 'Start publishing audio'}
          </button>
        )}
      </div>
      {publishMessage ? (
        <p className="text-sm leading-6" style={{ color: publishState === 'error' ? 'var(--us-danger)' : 'var(--us-muted)' }}>
          {publishMessage}
        </p>
      ) : null}
      {videoPublishError ? (
        <p className="text-sm leading-6" style={{ color: 'var(--us-danger)' }}>
          {videoPublishError}
        </p>
      ) : null}

      <div className="rounded-2xl border px-4 py-4" style={{ borderColor: 'var(--us-border)' }}>
        <p className="inline-flex items-center gap-1.5 text-sm font-semibold" style={{ color: 'var(--us-text)' }}>
          Audio processing
          <Hint text="For this speaker session only. Stop publishing before changing them." />
        </p>
        <div className="mt-3 space-y-3">
          <AudioEffectToggle
            checked={audioQuality.echoCancellation}
            disabled={busy}
            hint="Off by default to avoid music distortion"
            label="Echo cancellation"
            onChange={(checked) => updateAudioQuality('echoCancellation', checked)}
            tone="green"
          />
          <AudioEffectToggle
            checked={audioQuality.noiseSuppression}
            disabled={busy}
            hint="Off by default for natural source audio"
            label="Noise suppression"
            onChange={(checked) => updateAudioQuality('noiseSuppression', checked)}
            tone="blue"
          />
          <AudioEffectToggle
            checked={audioQuality.autoGainControl}
            disabled={busy || dynamics.compressorEnabled}
            hint={
              dynamics.compressorEnabled
                ? 'Turned off while the compressor is on, so the two do not fight'
                : 'Off by default to preserve dynamics'
            }
            label="Auto gain control"
            onChange={(checked) => updateAudioQuality('autoGainControl', checked)}
            tone="green"
          />
        </div>

        <div className="mt-4 border-t pt-4" style={{ borderColor: 'var(--us-border)' }}>
          <SpeakerDynamicsControls meter={dynamicsMeter} onChange={updateDynamics} settings={dynamics} />
          {dynamicsError ? (
            <p className="mt-2 text-sm leading-6" style={{ color: 'var(--us-danger)' }}>
              {dynamicsError}
            </p>
          ) : null}
          {dynamicsActive && publishState === 'publishing' && !dynamicsRef.current ? (
            <p className="mt-2 text-sm leading-6" style={{ color: 'var(--us-muted)' }}>
              Turned on after publishing started. Stop and start again to put it in the signal path.
            </p>
          ) : null}
        </div>
      </div>
    </SettingsPanel>
  )
}
