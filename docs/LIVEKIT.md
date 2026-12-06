# LiveKit

ablaut uses LiveKit for low-latency WebRTC listener and speaker audio.

LiveKit is included in the Docker Compose stack. A separate external LiveKit server is not required.

## Environment

Required variables:

```env
LIVEKIT_API_KEY=
LIVEKIT_API_SECRET=
LIVEKIT_URL=
```

Optional public display URL:

```env
LIVEKIT_PUBLIC_URL=
```

`LIVEKIT_API_SECRET` must never be exposed to browser code.

## Docker Service

`docker-compose.yml` includes:

- `livekit/livekit-server`
- `7880/tcp` for LiveKit HTTP/WebSocket API
- `7881/tcp` for RTC over TCP
- `50000-50100/udp` for RTC media

Local default:

```env
LIVEKIT_API_KEY=devkey
LIVEKIT_API_SECRET=change-me-livekit-secret
LIVEKIT_URL=ws://localhost:7880
```

For production, put LiveKit behind HTTPS/WSS or expose it directly with the required TCP/UDP ports, then set `LIVEKIT_URL` to the browser-reachable `wss://...` origin.

## Room Names

Channel token generation uses:

1. `channel.livekitRoomName`
2. `channel.roomName`
3. deterministic fallback: `ablaut_{eventSlug}_{channelSlug}`

Preserve stored room names when importing old ablaut data so existing rooms and clients continue to work.

## Token Endpoints

Listener tokens:

- `POST /api/livekit/listener-token`
- server-only token creation
- grants `roomJoin: true`
- grants `canSubscribe: true`
- grants `canPublish: false`

Speaker tokens:

- `POST /api/livekit/speaker-token`
- server-only token creation
- grants `roomJoin: true`
- grants `canPublish: true`
- grants `canPublishData: true`
- grants `canSubscribe` when requested

## Speaker Audio Defaults

The browser speaker page publishes microphone audio with these defaults off:

- echo cancellation
- noise suppression
- auto gain control

This keeps music and interpreted audio from being distorted by browser voice-processing effects.

Auto gain control stays off on the publishing side even when an translator wants level help. Browser AGC pumps between sentences and lifts the noise floor, and it damages the source for everyone subscribed to the channel. Level help belongs on the listening side instead, where one translator's preference stays their own.

Audio is published with DTX off and RED on. DTX silence detection misjudges a programme mix and can clip the first syllable after a pause, which is when an translator is listening hardest; RED is cheap packet-loss redundancy, worth it on a long-haul connection.

## Stage Video

A channel with `videoEnabled` set publishes stage video alongside the floor audio. It exists for one person: the away translator who cannot see the stage. It is not a listener feature, and no video reaches the congregation.

Enable it per channel with the **Stage video** switch in the channel form, or `videoEnabled` in the Payload admin. The speaker page then shows a camera picker beside the microphone picker; on channels without the flag, nothing changes.

Both tracks are published by the same participant. That is what keeps lips and voice aligned: RTP sync handles it, with no offset to configure. Two separate publishers would leave the translator with a picture that leads or trails the voice, which is worse than no picture.

Capture and publish settings:

| Setting | Value | Why |
| --- | --- | --- |
| Resolution | 1280x720 | Enough for lip reading |
| Frame rate | 25 | Motion matters more than sharpness |
| `contentHint` | `motion` | Encoder sacrifices detail, not frame rate |
| Degradation preference | `maintain-framerate` | Same reason |
| Codec | H.264 | Hardware decode on every translator laptop |
| Simulcast | on | A poor connection drops resolution instead of freezing |
| Max bitrate | 2.5 Mbps | Default profile for travelling venues |

The speaker token already grants `canPublish: true` with no source restriction, so no token change is needed to publish video.

Audio is published first, on its own. If the camera fails, the page reports it and keeps the audio live: the translator switches to the audio-only channel, or to an SRT feed. There is no automatic failover to configure — the fallback is a person choosing a different channel.

While publishing, the page holds a screen wake lock. A backgrounded tab is fine, because Chrome does not throttle an active WebRTC session behind another window, but sleep and screen lock do cut capture.

## Device Presets

The speaker page remembers which microphone and camera each channel used, so a morning means opening the page and pressing one button rather than hunting a twenty-entry device list.

Presets live in `localStorage` under `ablaut.devices.v1`, keyed by `eventSlug/channelSlug`, and are written whenever the operator changes a selection. Device ids are meaningless on another machine, so this is per machine and browser profile by design. Cookies would ride on every request to the domain for data the server never reads.

Restoring works in four steps, most reliable first:

1. Match the saved `deviceId` exactly. With permission persisted on HTTPS, ids stay stable across sessions.
2. Failing that, match the saved label exactly. This covers a cleared permission that regenerated the ids.
3. If two devices share the label, preselect it but make the operator confirm.
4. If nothing matches, show the operator which saved device is missing.

The page never falls back silently to a default device: a silent fallback publishes whatever the browser picked, and nobody notices until the translator says so. Devices are requested with `{ exact: deviceId }` so a missing one throws an error the page can report.

The selection is restored on load, but the page never publishes on its own. The operator presses go-live, so an open tab is never accidentally on air.

Cameras are sorted with `vMix Video YV12` first: it is already in a planar format the encoder wants, which skips one colour conversion. The device list is re-read on `devicechange`, because vMix virtual devices disappear and return when vMix restarts.

If `localStorage` is unavailable, as in a private window, the page says so rather than failing silently.

## Access Rules

Listener tokens are available only when:

- event status is `active`
- public listener pages are enabled
- channel is enabled
- channel listener page is enabled
- listener password/private mode is not active

Speaker tokens are available only when:

- event status is `active`
- channel is enabled
- speaker page is enabled
- speaker password is not required, or a valid speaker session cookie exists
