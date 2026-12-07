export type TransportStatus = 'idle' | 'webrtc_available'

export type ChannelStreamInfo = {
  /** Optional Icecast URL offered as compatibility mode when WebRTC will not connect. */
  fallbackUrl?: string | null
  transportStatus: TransportStatus
  webrtcAvailable: boolean
}
