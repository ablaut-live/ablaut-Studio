import { getLiveKitConfigOrNull } from '@/lib/livekit'

export type StreamHealthSnapshot = {
  livekitConfigured: boolean
  livekitUrl?: string
}

export async function getStreamHealthSnapshot(): Promise<StreamHealthSnapshot> {
  const livekit = getLiveKitConfigOrNull()

  return {
    livekitConfigured: Boolean(livekit),
    livekitUrl: livekit?.url,
  }
}

export async function checkLiveKitReachable(): Promise<boolean> {
  const livekit = getLiveKitConfigOrNull()

  if (!livekit) {
    return false
  }

  const httpUrl = livekit.url.replace(/^wss:\/\//, 'https://').replace(/^ws:\/\//, 'http://')

  try {
    const response = await fetch(httpUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(3000),
    })

    return response.ok || response.status === 404 || response.status === 405
  } catch {
    return false
  }
}
