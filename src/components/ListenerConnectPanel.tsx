'use client'

import { Room, RoomEvent, Track, type RemoteParticipant, type RemoteTrack, type RemoteTrackPublication } from 'livekit-client'
import { FormEvent, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

import { AppleIcon, CollapseImageIcon, ExpandImageIcon, FillBrowserIcon } from '@/components/ActionIcons'
import { AudioEffectToggle } from '@/components/AudioEffectToggle'
import { iosInstallCopy } from '@/lib/ios-install'
import { CompatibilityAudioPlayer, unlockBrowserAudioPlayback } from '@/components/CompatibilityAudioPlayer'
import { LiveAudioPlayerShell } from '@/components/LiveAudioPlayerShell'
import {
  listenerVideoKey,
  loadListenerVideoPreference,
  saveListenerVideoPreference,
} from '@/lib/listener-video'
import {
  bindMediaSession,
  configureMediaPlaybackSession,
  isLikelySafariBrowser,
  isMobileWebListener,
  resolveDefaultArtworkUrl,
} from '@/lib/streaming/media-session'

/**
 * The Fullscreen API is still prefixed in Safari, and the DOM typings do not
 * carry the prefixed members, so they are declared here rather than reached
 * for with `any`.
 */
type FullscreenCapableDocument = Document & {
  webkitExitFullscreen?: () => Promise<void> | void
  webkitFullscreenElement?: Element | null
}

type FullscreenCapableElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void
}

/** iPhone Safari puts no arbitrary element full screen — only a video, and only through this. */
type IosFullscreenVideo = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void
}

type ListenerConnectPanelProps = {
  channelName: string
  channelSlug: string
  eventSlug: string
  eventTitle: string
  fallbackUrl?: string | null
  hasListenerSession?: boolean
  iosTestflightUrl?: null | string
  listenerPasswordEnabled?: boolean | null
  listenerTokenMode?: 'public' | 'password' | 'private' | null
  videoEnabled?: boolean | null
  webrtcEnabled?: boolean | null
}

type ListenerTokenResponse = {
  token: string
  url: string
}

type ConnectionState = 'idle' | 'connecting' | 'connected' | 'unavailable' | 'error'
type ActiveTransport = 'compatibility' | 'webrtc' | null

function passwordRequired(
  listenerPasswordEnabled?: boolean | null,
  listenerTokenMode?: 'public' | 'password' | 'private' | null,
): boolean {
  return listenerPasswordEnabled === true || listenerTokenMode === 'password'
}

function resolveCompatibilityUrl(fallbackUrl?: string | null): string | null {
  return fallbackUrl?.trim() || null
}

type VideoSizeButtonProps = {
  icon: ReactNode
  label: string
  onClick: () => void
  showLabel: boolean
}

/** Sits on top of the picture, so the text goes once the picture is the whole view. */
function VideoSizeButton({ icon, label, onClick, showLabel }: VideoSizeButtonProps) {
  return (
    <button
      aria-label={label}
      className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-2xl text-xs font-medium text-white ${
        showLabel ? 'px-2.5' : 'w-9'
      }`}
      onClick={onClick}
      style={{ backgroundColor: 'color-mix(in srgb, var(--us-green-dark) 72%, transparent)' }}
      title={label}
      type="button"
    >
      {icon}
      {showLabel ? <span>{label}</span> : null}
    </button>
  )
}

export function ListenerConnectPanel({
  channelName,
  channelSlug,
  eventSlug,
  eventTitle,
  fallbackUrl,
  hasListenerSession: initialHasListenerSession = false,
  listenerPasswordEnabled,
  iosTestflightUrl,
  listenerTokenMode,
  videoEnabled,
  webrtcEnabled,
}: ListenerConnectPanelProps) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const roomRef = useRef<Room | null>(null)
  const skipDisconnectResetRef = useRef(false)
  const mediaSessionCleanupRef = useRef<(() => void) | null>(null)
  const attachedTrackRef = useRef<RemoteTrack | null>(null)
  const pendingTrackRef = useRef<RemoteTrack | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const videoShellRef = useRef<HTMLDivElement>(null)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [isFullBrowser, setIsFullBrowser] = useState(false)
  const attachedVideoRef = useRef<RemoteTrack | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [state, setState] = useState<ConnectionState>('idle')
  const [password, setPassword] = useState('')
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [passwordLoading, setPasswordLoading] = useState(false)
  const needsPassword = passwordRequired(listenerPasswordEnabled, listenerTokenMode)
  const [hasAccess, setHasAccess] = useState(!needsPassword || initialHasListenerSession)
  const compatibilityUrl = resolveCompatibilityUrl(fallbackUrl)
  const [activeTransport, setActiveTransport] = useState<ActiveTransport>(null)
  const [needsAudioUnlock, setNeedsAudioUnlock] = useState(false)
  const [hasAudioElement, setHasAudioElement] = useState(false)
  const [hasVideo, setHasVideo] = useState(false)
  // Full browser survives a camera dropout: the page comes back while there is
  // no picture, and the video fills the browser again when the camera returns.
  const fillsBrowser = isFullBrowser && hasVideo
  const isExpanded = isFullscreen || fillsBrowser
  // Starts true so the server-rendered markup matches the first client render;
  // the stored choice is read in an effect below.
  const [showVideo, setShowVideo] = useState(true)
  // The room event handlers are registered once at connect time, so they read
  // the live choice through a ref rather than a captured state value.
  const showVideoRef = useRef(true)
  const videoPreferenceLoadedRef = useRef(false)
  const videoPreferenceKey = listenerVideoKey(eventSlug, channelSlug)
  const [isPlaying, setIsPlaying] = useState(false)
  const [isBuffering, setIsBuffering] = useState(false)
  const [isMuted, setIsMuted] = useState(false)
  const showSafariHint = isLikelySafariBrowser() && Boolean(compatibilityUrl)
  const showWebRtcPlayer = activeTransport === 'webrtc' && state !== 'idle'

  const syncPlaybackState = useCallback(() => {
    const audio = audioRef.current

    if (!audio) {
      return
    }

    setIsPlaying(!audio.paused && !audio.ended)
    setIsMuted(audio.muted)
  }, [])

  const handleCompatibilityError = useCallback((errorMessage: string) => {
    setMessage(errorMessage)
  }, [])

  const isSpeakerAudioPublication = useCallback(
    (participant: RemoteParticipant, publication: RemoteTrackPublication): boolean => {
      return participant.identity.startsWith('speaker_') && publication.kind === Track.Kind.Audio
    },
    [],
  )

  const isSpeakerVideoPublication = useCallback(
    (participant: RemoteParticipant, publication: RemoteTrackPublication): boolean => {
      return participant.identity.startsWith('speaker_') && publication.kind === Track.Kind.Video
    },
    [],
  )

  /**
   * Stage video, for a translator who cannot see the platform. It is muted and
   * plays inline: the sound always comes from the audio track, so a muted
   * element is what lets it autoplay without a gesture.
   */
  const attachVideoTrack = useCallback((track: RemoteTrack) => {
    const video = videoRef.current

    if (track.kind !== Track.Kind.Video || !video) {
      return false
    }

    if (attachedVideoRef.current?.sid === track.sid) {
      return true
    }

    attachedVideoRef.current?.detach()
    attachedVideoRef.current = track
    track.attach(video)
    setHasVideo(true)

    void video.play().catch(() => {
      // Muted inline video should autoplay; if it does not, the controls show.
    })

    return true
  }, [])

  useEffect(() => {
    const syncFullscreen = () => {
      const doc = document as FullscreenCapableDocument
      setIsFullscreen(Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement))
    }

    // Covers Escape and the browser's own chrome, not just our button.
    document.addEventListener('fullscreenchange', syncFullscreen)
    document.addEventListener('webkitfullscreenchange', syncFullscreen)

    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen)
      document.removeEventListener('webkitfullscreenchange', syncFullscreen)
    }
  }, [])

  const toggleFullscreen = useCallback(() => {
    const shell = videoShellRef.current as FullscreenCapableElement | null

    if (!shell) {
      return
    }

    const doc = document as FullscreenCapableDocument

    if (doc.fullscreenElement ?? doc.webkitFullscreenElement) {
      void (doc.exitFullscreen?.() ?? doc.webkitExitFullscreen?.())
      return
    }

    // On an iPhone the shell cannot go full screen at all, so the video goes
    // instead. That hands over to the native player, which is fine here:
    // the track is muted and the audio plays separately.
    const iosVideo = videoRef.current as IosFullscreenVideo | null

    if (!shell.requestFullscreen && iosVideo?.webkitEnterFullscreen) {
      iosVideo.webkitEnterFullscreen()
      return
    }

    void (shell.requestFullscreen?.() ?? shell.webkitRequestFullscreen?.())
  }, [])

  useEffect(() => {
    if (!fillsBrowser) {
      return
    }

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const leaveOnEscape = (event: KeyboardEvent) => {
      const doc = document as FullscreenCapableDocument

      // In full screen, Escape only leaves full screen, back to full browser.
      if (event.key === 'Escape' && !(doc.fullscreenElement ?? doc.webkitFullscreenElement)) {
        setIsFullBrowser(false)
      }
    }

    window.addEventListener('keydown', leaveOnEscape)

    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', leaveOnEscape)
    }
  }, [fillsBrowser])

  const clearVideo = useCallback(() => {
    attachedVideoRef.current?.detach()
    attachedVideoRef.current = null

    const video = videoRef.current

    if (video) {
      video.srcObject = null
    }

    setHasVideo(false)
  }, [])

  /**
   * Subscribes or unsubscribes every speaker camera track in the room.
   *
   * Unsubscribing is what actually stops the bytes arriving. The room connects
   * with autoSubscribe, so a listener who wants audio only is subscribed to the
   * camera before this runs, and the server keeps sending until it is told not
   * to.
   */
  const applyVideoSubscription = useCallback(
    (room: null | Room, subscribed: boolean) => {
      if (!room) {
        return
      }

      for (const participant of room.remoteParticipants.values()) {
        for (const publication of participant.trackPublications.values()) {
          if (!isSpeakerVideoPublication(participant, publication)) {
            continue
          }

          if (publication.isSubscribed !== subscribed) {
            void publication.setSubscribed(subscribed)
          }
        }
      }
    },
    [isSpeakerVideoPublication],
  )

  const clearMediaSessionBinding = useCallback(() => {
    mediaSessionCleanupRef.current?.()
    mediaSessionCleanupRef.current = null
  }, [])

  const clearWebRtcAudio = useCallback(() => {
    clearMediaSessionBinding()
    pendingTrackRef.current = null

    if (attachedTrackRef.current) {
      attachedTrackRef.current.detach()
      attachedTrackRef.current = null
    }

    const audio = audioRef.current

    if (audio) {
      audio.pause()
      audio.srcObject = null
      audio.load()
    }

    setHasAudioElement(false)
    setIsPlaying(false)
    setIsBuffering(false)
  }, [clearMediaSessionBinding])

  const bindWebRtcMediaSession = useCallback(
    (element: HTMLMediaElement) => {
      clearMediaSessionBinding()
      configureMediaPlaybackSession()

      mediaSessionCleanupRef.current = bindMediaSession({
        artist: eventTitle,
        artworkUrl: resolveDefaultArtworkUrl(),
        audioElement: element,
        onPause: () => {
          element.pause()
          syncPlaybackState()
        },
        onPlay: async () => {
          await roomRef.current?.startAudio()
          await element.play()
          syncPlaybackState()
        },
        title: channelName,
      })
    },
    [channelName, clearMediaSessionBinding, eventTitle, syncPlaybackState],
  )

  const attachAudioTrack = useCallback(
    (track: RemoteTrack) => {
      if (track.kind !== Track.Kind.Audio) {
        return false
      }

      const audio = audioRef.current

      if (!audio) {
        pendingTrackRef.current = track
        return false
      }

      if (attachedTrackRef.current?.sid === track.sid) {
        return true
      }

      if (attachedTrackRef.current) {
        attachedTrackRef.current.detach()
        attachedTrackRef.current = null
      }

      attachedTrackRef.current = track
      pendingTrackRef.current = null
      track.attach(audio)
      audio.volume = 1
      audio.setAttribute('playsinline', 'true')
      audio.setAttribute('webkit-playsinline', 'true')
      bindWebRtcMediaSession(audio)
      setHasAudioElement(true)
      setState('connected')
      setActiveTransport('webrtc')
      setMessage(`Connected to ${channelName}. Audio will play when a speaker is live.`)

      void audio.play().catch(() => {
        setNeedsAudioUnlock(true)
        setMessage(`Connected to ${channelName}. Tap "Enable audio" below if you do not hear the stream.`)
      })

      void roomRef.current?.startAudio().catch(() => {
        setNeedsAudioUnlock(true)
      })

      syncPlaybackState()
      return true
    },
    [bindWebRtcMediaSession, channelName, syncPlaybackState],
  )

  const attachExistingVideo = useCallback(
    (room: null | Room) => {
      if (!room || !showVideoRef.current) {
        return false
      }

      for (const participant of room.remoteParticipants.values()) {
        for (const publication of participant.trackPublications.values()) {
          if (!isSpeakerVideoPublication(participant, publication)) {
            continue
          }

          if (!publication.isSubscribed) {
            void publication.setSubscribed(true)
          }

          if (publication.track) {
            return attachVideoTrack(publication.track)
          }
        }
      }

      return false
    },
    [attachVideoTrack, isSpeakerVideoPublication],
  )

  const attachExistingAudio = useCallback(
    (room: Room) => {
      attachExistingVideo(room)

      for (const participant of room.remoteParticipants.values()) {
        for (const publication of participant.trackPublications.values()) {
          if (!isSpeakerAudioPublication(participant, publication)) {
            continue
          }

          if (!publication.isSubscribed) {
            void publication.setSubscribed(true)
          }

          if (publication.track) {
            return attachAudioTrack(publication.track)
          }
        }
      }

      return false
    },
    [attachAudioTrack, attachExistingVideo, isSpeakerAudioPublication],
  )

  useEffect(() => {
    window.localStorage.setItem(
      'ablaut:last-listener-channel',
      JSON.stringify({ channelSlug, eventSlug, savedAt: new Date().toISOString() }),
    )

    return () => {
      clearWebRtcAudio()
      roomRef.current?.disconnect()
      roomRef.current = null
    }
  }, [channelSlug, eventSlug, clearWebRtcAudio])

  useEffect(() => {
    if (!videoEnabled) {
      return
    }

    const stored = loadListenerVideoPreference(videoPreferenceKey)
    showVideoRef.current = stored
    videoPreferenceLoadedRef.current = true
    setShowVideo(stored)
  }, [videoEnabled, videoPreferenceKey])

  useEffect(() => {
    showVideoRef.current = showVideo

    // Only once the stored choice has been read, so the default does not get
    // written back as if the listener had chosen it.
    if (videoPreferenceLoadedRef.current) {
      saveListenerVideoPreference(videoPreferenceKey, showVideo)
    }

    applyVideoSubscription(roomRef.current, showVideo)

    if (showVideo) {
      // A track that has to be re-subscribed arrives through TrackSubscribed;
      // this only picks up one that is already here.
      attachExistingVideo(roomRef.current)
      return
    }

    clearVideo()
  }, [applyVideoSubscription, attachExistingVideo, clearVideo, showVideo, videoPreferenceKey])

  useEffect(() => {
    if (activeTransport === 'compatibility' || !pendingTrackRef.current) {
      return
    }

    attachAudioTrack(pendingTrackRef.current)
  }, [activeTransport, attachAudioTrack])

  useEffect(() => {
    const audio = audioRef.current

    if (!audio || !showWebRtcPlayer) {
      return
    }

    const onPlaying = () => {
      setIsBuffering(false)
      syncPlaybackState()
    }
    const onPause = () => {
      setIsBuffering(false)
      syncPlaybackState()
    }
    const onWaiting = () => setIsBuffering(true)
    const onCanPlay = () => setIsBuffering(false)

    audio.addEventListener('playing', onPlaying)
    audio.addEventListener('pause', onPause)
    audio.addEventListener('waiting', onWaiting)
    audio.addEventListener('canplay', onCanPlay)

    return () => {
      audio.removeEventListener('playing', onPlaying)
      audio.removeEventListener('pause', onPause)
      audio.removeEventListener('waiting', onWaiting)
      audio.removeEventListener('canplay', onCanPlay)
    }
  }, [showWebRtcPlayer, syncPlaybackState])

  useEffect(() => {
    function resumeWebRtcAfterForeground() {
      if (document.hidden || activeTransport !== 'webrtc') {
        return
      }

      const room = roomRef.current
      const audio = audioRef.current

      if (!room || !audio) {
        return
      }

      void room
        .startAudio()
        .then(() => {
          if (audio.paused) {
            return audio.play()
          }

          return undefined
        })
        .catch(() => {})
    }

    document.addEventListener('visibilitychange', resumeWebRtcAfterForeground)

    return () => {
      document.removeEventListener('visibilitychange', resumeWebRtcAfterForeground)
    }
  }, [activeTransport])

  async function unlockAudioPlayback() {
    const room = roomRef.current

    if (!room) {
      return
    }

    try {
      await room.startAudio()
      setNeedsAudioUnlock(false)

      const audio = audioRef.current

      if (audio) {
        await audio.play()
        syncPlaybackState()
      }

      setMessage(`Connected to ${channelName}. Audio playback is enabled.`)
    } catch (error) {
      console.error('Unable to unlock listener audio playback', error)
      setMessage(`Connected to ${channelName}. Your browser blocked audio playback — use the player controls below.`)
    }
  }

  const toggleWebRtcPlayback = useCallback(async () => {
    const audio = audioRef.current

    if (!audio || !hasAudioElement) {
      return
    }

    try {
      if (audio.paused) {
        await roomRef.current?.startAudio()
        await audio.play()
      } else {
        audio.pause()
      }
    } catch {
      setNeedsAudioUnlock(true)
    }

    syncPlaybackState()
  }, [hasAudioElement, syncPlaybackState])

  const toggleWebRtcMute = useCallback(() => {
    const audio = audioRef.current

    if (!audio) {
      return
    }

    audio.muted = !audio.muted
    setIsMuted(audio.muted)
  }, [])

  async function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPasswordError(null)
    setPasswordLoading(true)

    const response = await fetch('/api/listener/verify-password', {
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

    setPasswordLoading(false)

    if (!response.ok) {
      setPasswordError('Incorrect listener password.')
      return
    }

    setHasAccess(true)
    setMessage('Password accepted. You can connect to the stream.')
  }

  async function connectWebRtc() {
    if (webrtcEnabled === false) {
      setState('unavailable')
      setMessage('WebRTC is disabled for this channel. Use compatibility mode if available.')
      return
    }

    if (listenerTokenMode === 'private') {
      setState('unavailable')
      setMessage('This listener channel is private. Contact the event organizer for access.')
      return
    }

    if (needsPassword && !hasAccess) {
      setState('unavailable')
      setMessage('Enter the listener password before connecting.')
      return
    }

    setState('connecting')
    setMessage('Requesting listener token...')
    setActiveTransport(null)
    setNeedsAudioUnlock(false)

    skipDisconnectResetRef.current = true
    roomRef.current?.disconnect()
    roomRef.current = null
    clearWebRtcAudio()

    let response: Response

    try {
      response = await fetch('/api/livekit/listener-token', {
        body: JSON.stringify({ channelSlug, eventSlug }),
        headers: {
          'Content-Type': 'application/json',
        },
        method: 'POST',
      })
    } catch (error) {
      console.error('Listener token request failed', error)
      setState('error')
      setMessage(
        compatibilityUrl
          ? 'Could not reach the server for a listener token. Try compatibility mode below.'
          : 'Could not reach the server for a listener token. Try again in a moment.',
      )
      return
    }

    if (!response.ok) {
      setState(response.status === 403 ? 'unavailable' : 'error')
      setMessage(
        response.status === 403
          ? 'Unable to connect. Check that a listener password is configured on the event.'
          : 'Unable to connect to this listener channel right now.',
      )
      return
    }

    let tokenPayload: ListenerTokenResponse

    try {
      tokenPayload = (await response.json()) as ListenerTokenResponse
    } catch (error) {
      console.error('Listener token response was not valid JSON', error)
      setState('error')
      setMessage(
        compatibilityUrl
          ? 'The server returned an invalid listener token. Try compatibility mode below.'
          : 'The server returned an invalid listener token. Try again in a moment.',
      )
      return
    }

    const { token, url } = tokenPayload

    if (!token || !url) {
      setState('error')
      setMessage(
        compatibilityUrl
          ? 'The server returned an incomplete listener token. Try compatibility mode below.'
          : 'The server returned an incomplete listener token. Try again in a moment.',
      )
      return
    }

    try {
      clearWebRtcAudio()

      const room = new Room({
        adaptiveStream: false,
        dynacast: false,
      })
      roomRef.current = room

      room
        .on(
          RoomEvent.TrackSubscribed,
          (track: RemoteTrack, publication: RemoteTrackPublication, participant: RemoteParticipant) => {
            if (isSpeakerAudioPublication(participant, publication)) {
              attachAudioTrack(track)
              return
            }

            if (isSpeakerVideoPublication(participant, publication)) {
              // autoSubscribe hands us the camera whether or not it is wanted.
              if (!showVideoRef.current) {
                void publication.setSubscribed(false)
                return
              }

              attachVideoTrack(track)
            }
          },
        )
        .on(RoomEvent.TrackUnsubscribed, (_track, publication, participant) => {
          if (isSpeakerVideoPublication(participant, publication)) {
            clearVideo()
          }
        })
        .on(RoomEvent.TrackPublished, (publication, participant) => {
          if (isSpeakerVideoPublication(participant, publication)) {
            if (publication.isSubscribed !== showVideoRef.current) {
              void publication.setSubscribed(showVideoRef.current)
            }
            return
          }

          if (!isSpeakerAudioPublication(participant, publication)) {
            return
          }

          if (!publication.isSubscribed) {
            void publication.setSubscribed(true)
          }

          attachExistingAudio(room)
        })
        .on(RoomEvent.AudioPlaybackStatusChanged, () => {
          setNeedsAudioUnlock(room.canPlaybackAudio === false)
        })
        .on(RoomEvent.Disconnected, () => {
          clearVideo()
          clearWebRtcAudio()

          if (skipDisconnectResetRef.current) {
            skipDisconnectResetRef.current = false
            return
          }

          setState('idle')
          setActiveTransport(null)
          setNeedsAudioUnlock(false)
          setMessage('Disconnected from the listener channel.')
        })

      await room.connect(url, token, {
        autoSubscribe: true,
      })

      try {
        await room.startAudio()
      } catch (startAudioError) {
        console.warn('LiveKit startAudio failed; user may need to tap Enable audio', startAudioError)
        setNeedsAudioUnlock(true)
      }

      const attached = attachExistingAudio(room)
      setState('connected')
      setActiveTransport('webrtc')
      setMessage(
        attached
          ? `Connected to ${channelName}.`
          : `Connected to ${channelName}. Waiting for the speaker to go live…`,
      )

      if (!attached) {
        const retryUntil = Date.now() + 15000
        const retryTimer = window.setInterval(() => {
          if (Date.now() > retryUntil || attachExistingAudio(room)) {
            window.clearInterval(retryTimer)
          }
        }, 500)
      }
    } catch (error) {
      console.error('Listener WebRTC connection failed', error)
      setState('error')
      setActiveTransport(null)
      setMessage(
        compatibilityUrl
          ? 'The WebRTC connection failed. Try compatibility mode below.'
          : 'The WebRTC connection failed. Try again or use the fallback link if available.',
      )
    }
  }

  function connectCompatibilityMode() {
    if (!compatibilityUrl) {
      setState('unavailable')
      setMessage('Compatibility mode is not configured for this channel.')
      return
    }

    if (activeTransport === 'compatibility') {
      return
    }

    beginCompatibilityMode()
  }

  function beginCompatibilityMode() {
    if (!compatibilityUrl) {
      return
    }

    unlockBrowserAudioPlayback()
    skipDisconnectResetRef.current = true

    const room = roomRef.current
    roomRef.current = null
    clearWebRtcAudio()
    room?.disconnect()

    setActiveTransport('compatibility')
    setNeedsAudioUnlock(false)
    setState('connected')
    setMessage('Listening via the external compatibility stream.')
  }

  async function listenNow() {
    await connectWebRtc()
  }

  const listenNowLabel =
    state === 'connecting'
      ? 'Connecting…'
      : state === 'connected' && activeTransport === 'webrtc'
        ? 'Listening'
        : 'Listen now'

  if (needsPassword && !hasAccess) {
    return (
      <div className="mt-6">
        <p className="text-sm leading-6" style={{ color: 'var(--us-muted)' }}>
          This channel requires the event listener password before you can connect.
        </p>
        <form className="mt-4 space-y-3" onSubmit={submitPassword}>
          <label className="block text-sm font-medium" style={{ color: 'var(--us-text)' }}>
            Listener password
            <input
              className="us-input mt-2"
              onChange={(event) => setPassword(event.target.value)}
              type="password"
              value={password}
            />
          </label>
          {passwordError ? (
            <p className="text-sm" style={{ color: 'var(--us-danger)' }}>
              {passwordError}
            </p>
          ) : null}
          <button className="us-button-primary w-full px-6 py-3 text-sm font-medium" disabled={passwordLoading} type="submit">
            {passwordLoading ? 'Checking...' : 'Continue'}
          </button>
        </form>
      </div>
    )
  }

  return (
    <div className="mt-6">
      <button
        type="button"
        className="us-button-primary w-full px-6 py-4 text-lg font-semibold"
        disabled={state === 'connecting' || (state === 'connected' && activeTransport === 'webrtc')}
        onClick={() => {
          void listenNow()
        }}
      >
        {listenNowLabel}
      </button>

      {message && activeTransport !== 'compatibility' ? (
        <p className="mt-4 text-sm leading-6" style={{ color: state === 'error' ? 'var(--us-danger)' : 'var(--us-muted)' }}>
          {message}
        </p>
      ) : null}

      {needsAudioUnlock && activeTransport === 'webrtc' ? (
        <button
          type="button"
          className="us-button-secondary mt-3 w-full px-6 py-3 text-sm font-medium"
          onClick={() => {
            void unlockAudioPlayback()
          }}
        >
          Enable audio
        </button>
      ) : null}

      {state === 'connected' && activeTransport === 'webrtc' && !hasAudioElement ? (
        <p className="mt-3 rounded-2xl border px-4 py-3 text-sm leading-6" style={{ borderColor: 'var(--us-border)', color: 'var(--us-muted)' }}>
          Connected. Start speaking on the speaker page for this channel, then audio will play here.
        </p>
      ) : null}

      {state === 'connected' && activeTransport === 'webrtc' && hasAudioElement && isMobileWebListener() ? (
        <p className="mt-3 rounded-2xl border px-4 py-3 text-sm leading-6" style={{ borderColor: 'var(--us-border)', color: 'var(--us-muted)' }}>
          Pause and resume from your lock screen or notification shade while listening.
        </p>
      ) : null}

      <audio ref={audioRef} className="hidden" playsInline preload="auto" />

      <div
        className={
          hasVideo
            ? `bg-black ${
                isExpanded
                  ? `flex items-center justify-center ${
                      // Above the app's own bars, which a signed-in listener also has.
                      fillsBrowser ? 'fixed inset-0 z-[10050]' : 'relative h-full w-full'
                    }`
                  : 'relative mb-3 overflow-hidden rounded-2xl'
              }`
            : 'hidden'
        }
        ref={videoShellRef}
      >
        <video
          className={isExpanded ? 'h-full w-full object-contain' : 'w-full'}
          muted
          playsInline
          ref={videoRef}
        />
        <div className="absolute right-2 top-2 flex gap-2">
          {isFullscreen ? null : (
            <VideoSizeButton
              icon={fillsBrowser ? <CollapseImageIcon /> : <FillBrowserIcon />}
              label={fillsBrowser ? 'Exit full browser' : 'Full browser'}
              onClick={() => setIsFullBrowser((current) => !current)}
              showLabel={!isExpanded}
            />
          )}
          <VideoSizeButton
            icon={isFullscreen ? <CollapseImageIcon /> : <ExpandImageIcon />}
            label={isFullscreen ? 'Exit full screen' : 'Full screen'}
            onClick={toggleFullscreen}
            showLabel={!isExpanded}
          />
        </div>
      </div>

      {videoEnabled ? (
        <div className="mb-3">
          <AudioEffectToggle
            checked={showVideo}
            hint="Audio only uses far less data. Turn this off if you are on mobile data, or if you just want to listen."
            label="Show video"
            onChange={setShowVideo}
            tone="blue"
          />
        </div>
      ) : null}

      {showWebRtcPlayer ? (
        <LiveAudioPlayerShell
          disabled={!hasAudioElement || state === 'connecting'}
          isBuffering={isBuffering || state === 'connecting'}
          isMuted={isMuted}
          isPlaying={isPlaying}
          label="Live"
          mode="Live"
          onToggleMute={toggleWebRtcMute}
          onTogglePlayback={() => {
            void toggleWebRtcPlayback()
          }}
        />
      ) : null}

      {activeTransport === 'compatibility' && compatibilityUrl ? (
        <CompatibilityAudioPlayer
          label="Compatibility"
          onError={handleCompatibilityError}
          streamUrl={compatibilityUrl}
        />
      ) : null}

      <details className="mt-5 rounded-2xl border px-4 py-4" style={{ borderColor: 'var(--us-border)' }}>
        <summary className="cursor-pointer text-sm font-semibold" style={{ color: 'var(--us-green-dark)' }}>
          Having trouble?
        </summary>
        <div className="mt-4 space-y-3">
          {iosTestflightUrl ? (
            <div className="rounded-2xl border px-4 py-3" style={{ borderColor: 'var(--us-border)' }}>
              <p className="text-sm font-semibold" style={{ color: 'var(--us-text)' }}>
                Listening on an iPhone or iPad?
              </p>
              <p className="mt-1 text-sm leading-6" style={{ color: 'var(--us-muted)' }}>
                Safari stops the audio when the screen turns off. The app keeps playing.
              </p>
              <a
                className="us-button-secondary mt-3 inline-flex items-center gap-2 px-3 py-2 text-sm font-medium"
                href={iosTestflightUrl}
                rel="noreferrer"
                target="_blank"
              >
                <AppleIcon />
                {iosInstallCopy(iosTestflightUrl).listenerAction}
              </a>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span className={`us-chip ${activeTransport === 'webrtc' ? 'us-chip-blue' : 'us-chip-muted'}`}>
              {activeTransport === 'webrtc' ? 'Live: low-latency' : 'Primary: low-latency'}
            </span>
            {compatibilityUrl ? (
              <span className={`us-chip ${activeTransport === 'compatibility' ? 'us-chip-blue' : 'us-chip-muted'}`}>
                {activeTransport === 'compatibility' ? 'Live: compatibility mode' : 'Fallback: compatibility mode'}
              </span>
            ) : (
              <span className="us-chip us-chip-muted">No compatibility fallback</span>
            )}
          </div>

          {showSafariHint ? (
            <p className="rounded-2xl border px-4 py-3 text-sm leading-6" style={{ borderColor: 'var(--us-border)', color: 'var(--us-muted)' }}>
              On iPhone Safari, listening usually works right away. If not, try compatibility mode below.
            </p>
          ) : null}

          {compatibilityUrl ? (
            <button
              type="button"
              className={`${activeTransport === 'compatibility' ? 'us-button-primary' : 'us-button-secondary'} w-full px-6 py-3 text-sm font-medium`}
              disabled={activeTransport === 'compatibility'}
              onClick={connectCompatibilityMode}
            >
              {activeTransport === 'compatibility'
                ? 'Listening via compatibility mode'
                : 'Try compatibility mode (slower, more reliable)'}
            </button>
          ) : null}

          {state === 'connected' && activeTransport === 'webrtc' ? (
            <button
              type="button"
              className="us-button-secondary w-full px-6 py-3 text-sm font-medium"
              onClick={connectWebRtc}
            >
              Reconnect
            </button>
          ) : null}

          {activeTransport !== 'compatibility' && fallbackUrl ? (
            <a
              href={fallbackUrl}
              className="us-button-secondary inline-flex w-full justify-center px-6 py-3 text-sm font-medium"
              rel="noreferrer"
              target="_blank"
            >
              Open external fallback stream
            </a>
          ) : null}
        </div>
      </details>
    </div>
  )
}
