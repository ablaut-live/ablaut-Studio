'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import { LiveAudioPlayerShell } from '@/components/LiveAudioPlayerShell'

type CompatibilityAudioPlayerProps = {
  label?: string
  onError?: (message: string) => void
  streamUrl: string
}

/**
 * Plays an external Icecast stream through a plain audio element.
 *
 * This is compatibility mode: offered when WebRTC will not connect, for a
 * channel that has an Icecast URL configured. It is an ordinary continuous
 * stream, so no manifest handling or segment logic is involved.
 */

/** Preserves autoplay permission when switching transports from a button click. */
export function unlockBrowserAudioPlayback(): void {
  if (typeof document === 'undefined') {
    return
  }

  const audio = document.createElement('audio')
  audio.setAttribute('playsinline', 'true')
  audio.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBAAAAABAAEAQB8AAAB9AAACABAAZGF0YQQAAAAAAA=='
  void audio.play().catch(() => {})
}

export function CompatibilityAudioPlayer({ label, onError, streamUrl }: CompatibilityAudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [isBuffering, setIsBuffering] = useState(true)
  const [isMuted, setIsMuted] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)

  useEffect(() => {
    const audio = audioRef.current

    if (!audio) {
      return
    }

    audio.src = streamUrl
    audio.load()

    void audio.play().catch(() => {
      // Autoplay refused; the operator can press play on the shell.
      setIsPlaying(false)
    })

    return () => {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
  }, [streamUrl])

  const handleError = useCallback(() => {
    setIsPlaying(false)
    setIsBuffering(false)
    onError?.('The compatibility stream could not be played.')
  }, [onError])

  function togglePlayback() {
    const audio = audioRef.current

    if (!audio) {
      return
    }

    if (audio.paused) {
      // Jump back to live rather than resuming where it was paused.
      audio.load()
      void audio.play().catch(handleError)
      return
    }

    audio.pause()
  }

  function toggleMute() {
    const audio = audioRef.current

    if (!audio) {
      return
    }

    audio.muted = !audio.muted
    setIsMuted(audio.muted)
  }

  return (
    <div>
      <audio
        onError={handleError}
        onPause={() => setIsPlaying(false)}
        onPlaying={() => {
          setIsPlaying(true)
          setIsBuffering(false)
        }}
        onWaiting={() => setIsBuffering(true)}
        playsInline
        preload="none"
        ref={audioRef}
      />
      <LiveAudioPlayerShell
        isBuffering={isBuffering}
        isMuted={isMuted}
        isPlaying={isPlaying}
        label={label}
        mode="Compatibility stream"
        onToggleMute={toggleMute}
        onTogglePlayback={togglePlayback}
      />
    </div>
  )
}
