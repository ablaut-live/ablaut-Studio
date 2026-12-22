FROM python:3.12-slim
RUN pip install --no-cache-dir livekit==1.4.0
WORKDIR /app
# demo.wav is demo.txt spoken by the Kokoro v1.0 text-to-speech model (Apache 2.0),
# voice af_heart, speed 0.95, with 0.8 s of silence after each paragraph.
COPY player.py demo.wav ./
USER nobody
CMD ["python", "-u", "player.py"]
