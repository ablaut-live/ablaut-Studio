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

A channel with `videoEnabled` set publishes stage video alongside the floor audio. It exists for one person: the away translator who cannot see the stage. Everyone else on the channel is there for the audio, so receivers treat video as optional and drop it when it is not being watched — see **Receiving stage video** below.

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

### Receiving stage video

The camera track is the expensive part of the stream — roughly an order of magnitude more data than the audio — so every receiver is built to shed it.

| Receiver | Behaviour |
| --- | --- |
| Listener page | Shows the video, with a **Show video** switch to turn it off. On by default. **Full browser** fills the browser window; **Full screen** takes the whole display. |
| Speaker page monitor | Always shows it; this is the translator's own feed. |
| Mobile app | Shows it while the app is in the foreground, and drops it when the screen goes off. |

All three **unsubscribe** rather than merely hide the element. That distinction is the whole point: a hidden `<video>` with a live subscription still pays for every frame. Both the listener page and the speaker monitor connect with `autoSubscribe`, so the camera arrives whether or not it is wanted and the server keeps sending until it is told to stop — the receiver has to say so explicitly.

The listener's choice is remembered per channel in `localStorage` under `ablaut.listenerVideo.v1` (see `src/lib/listener-video.ts`). It is a per-browser convenience, not server state, and a listener who has never touched the switch gets whatever the channel publishes.

In the mobile app the trigger is the Flutter app lifecycle: `resumed` subscribes, `paused`/`hidden`/`detached` unsubscribe, and `inactive` is ignored because it fires for the notification shade and incoming calls, where re-subscribing would cost more than it saves. Audio is never touched by any of this — background audio with the screen off is the only reason the app exists.

## Microphone Dynamics

A console channel strip compresses and gates in hardware. A laptop or USB microphone has nothing in front of it, so every listener gets whatever distance the speaker happened to stand at. The speaker page can supply that missing channel strip in the browser.

This is deliberately not the browser's auto gain control. AGC is opaque, pumps between sentences and changes behaviour between browser versions. These are explicit parameters the operator sets and watches on a meter. Enabling the compressor turns AGC off, because two automatic gain stages fight each other.

Both are **off by default**. A channel fed from a mixing desk should leave them off.

The chain, inserted between capture and publish:

```text
source → highpass 80 Hz → gate (AudioWorklet) → compressor → makeup gain → analyser → published track
```

The processed track is published with `source: Track.Source.Microphone`, so the rest of the app resolves it exactly as before. If the chain fails to build, the page falls back to the raw microphone and says so rather than publishing silence.

Parameters are applied to the live graph, so the operator can set a threshold while the speaker is actually talking. Unlike the capture-level toggles, none of this needs a republish.

### The gate

The Web Audio API has a compressor but no gate, so `public/worklets/ablaut-gate.js` provides one on the audio thread. Four details matter more than the slider ranges:

- **Hysteresis.** The gate opens at the threshold but does not close until the signal falls a few dB below it. Without this it chatters on every word boundary, which is more distracting than the room noise it was meant to remove.
- **Hold.** After the signal drops, the gate stays open for the hold time. This, not a fast attack, is what stops a gate chopping the quiet tail of a word. Raise hold before lowering the threshold.
- **Depth, not silence.** A closed gate attenuates by `range` dB rather than muting. Room tone dipping 25 dB sounds natural; room tone vanishing entirely sounds like a dropped connection, and a translator listening for trouble cannot tell the two apart.
- **Attack is fixed at 1 ms.** Fast enough that no word loses its first sound, slow enough that the gain change does not click. A truly instantaneous attack clicks.

The level detector decays on its own short time constant (30 ms), deliberately not the gate's release. Tying the two together makes the detector crawl down from speech level for as long as the release is set, so the gate cannot notice silence until long afterwards — with a 250 ms release that was over a second.

### Chrome's hidden makeup gain

`DynamicsCompressorNode` applies an internal makeup gain the specification does not describe. Measured on this graph at threshold -24 dB, ratio 3:1, knee 12 dB:

| Input | Output | Gain | Reduction |
| --- | --- | --- | --- |
| -60 dB | -52.8 dB | +7.2 dB | -0.45 dB |
| -30 dB | -22.8 dB | +7.2 dB | -0.45 dB |
| -18 dB | -11.7 dB | +6.3 dB | -1.33 dB |
| -6 dB | -6.4 dB | -0.4 dB | -7.59 dB |
| 0 dB | -4.2 dB | -4.2 dB | -11.49 dB |

So the node adds a flat +7.2 dB below the threshold and scales back above it, such that a 0 dBFS input still lands under 0 dBFS out. It is self-protecting against clipping.

Two consequences. The presets add **no makeup gain of their own** — stacking more on top is what clips the Opus encoder. And the drawn curve shows the *shape* (where compression starts, how soft the knee is, how hard the ratio bites) rather than absolute output levels, with the meters carrying the absolute truth.

### Presets

Someone setting up a microphone five minutes before a service wants a working starting point, not six sliders, so presets come first in the UI: **Gentle** (quiet room, speaker stays near the mic), **Noisy room** (air conditioning, traffic, chatter between sentences) and **Strong** (speaker moves around, or swings between whisper and shout).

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
