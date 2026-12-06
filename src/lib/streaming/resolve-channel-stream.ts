import type { Channel } from '@/payload-types'
import type { ChannelStreamInfo, TransportStatus } from '@/lib/streaming/types'

type ResolveChannelStreamInput = {
  channel: Pick<Channel, 'icecastFallbackUrl' | 'slug' | 'webrtcEnabled'>
}

function resolveTransportStatus(webrtcAvailable: boolean): TransportStatus {
  return webrtcAvailable ? 'webrtc_available' : 'idle'
}

/**
 * Listeners connect over WebRTC. An optional Icecast URL is offered as
 * compatibility mode for anyone whose network will not carry WebRTC.
 */
export function resolveChannelStreamInfo({ channel }: ResolveChannelStreamInput): ChannelStreamInfo {
  const webrtcAvailable = channel.webrtcEnabled !== false

  return {
    fallbackUrl: channel.icecastFallbackUrl?.trim() || null,
    transportStatus: resolveTransportStatus(webrtcAvailable),
    webrtcAvailable,
  }
}
