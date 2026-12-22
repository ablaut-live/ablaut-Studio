FROM python:3.12-slim
RUN pip install --no-cache-dir livekit==1.4.0
WORKDIR /app
# demo.wav is demo.txt spoken by: espeak-ng -v en-gb -s 145 -g 4 -w demo.wav -f demo.txt
COPY player.py demo.wav ./
USER nobody
CMD ["python", "-u", "player.py"]
