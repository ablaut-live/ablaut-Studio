"""Plays a spoken loop into one ablaut channel until it is stopped.

It joins like any speaker does, through the channel's public speaker link, so
it needs no API keys. It exits when the connection ends; Docker restarts it.
"""

import array
import asyncio
import json
import os
import sys
import urllib.request
import wave
from urllib.parse import urlparse

from livekit import rtc

FRAME_MS = 20


def fetch_token(speak_link: str) -> dict:
    link = urlparse(speak_link)
    parts = [part for part in link.path.split("/") if part]
    if len(parts) != 3 or parts[0] != "speak":
        sys.exit("SPEAK_LINK must look like https://server/speak/event/channel")
    request = urllib.request.Request(
        f"{link.scheme}://{link.netloc}/api/livekit/speaker-token",
        data=json.dumps(
            {
                "eventSlug": parts[1],
                "channelSlug": parts[2],
                "identity": "speaker_demo",
                "canSubscribe": False,
            }
        ).encode(),
        headers={"Content-Type": "application/json", "User-Agent": "ablaut-demo-player"},
    )
    with urllib.request.urlopen(request, timeout=20) as response:
        return json.load(response)


async def play(path: str, speak_link: str) -> None:
    with wave.open(path) as audio:
        rate, channels = audio.getframerate(), audio.getnchannels()
        samples = array.array("h", audio.readframes(audio.getnframes()))

    credentials = fetch_token(speak_link)
    ended = asyncio.Event()
    room = rtc.Room()
    room.on("disconnected", lambda *_: ended.set())
    await room.connect(credentials["url"], credentials["token"])

    source = rtc.AudioSource(rate, channels)
    track = rtc.LocalAudioTrack.create_audio_track("demo", source)
    await room.local_participant.publish_track(
        track, rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE)
    )
    print(f"Playing into {speak_link}", flush=True)

    size = rate * FRAME_MS // 1000 * channels
    # A last partial frame is dropped; it is under 20 ms.
    frames = [samples[i : i + size] for i in range(0, len(samples) - size + 1, size)]
    while not ended.is_set():
        for frame in frames:
            if ended.is_set():
                break
            # Waits once the source's buffer is full, which keeps real time.
            await source.capture_frame(
                rtc.AudioFrame(frame.tobytes(), rate, channels, size // channels)
            )
    sys.exit("Disconnected, restarting.")


if __name__ == "__main__":
    asyncio.run(play(os.environ.get("AUDIO_FILE", "/app/demo.wav"), os.environ["SPEAK_LINK"]))
