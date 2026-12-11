FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    MODEL_CACHE_DIR=/models \
    HF_HOME=/models/hf \
    OMP_NUM_THREADS=2

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 worker \
    && mkdir /models && chown worker /models

WORKDIR /app
COPY pyproject.toml ./
COPY src ./src
RUN pip install .

USER worker
# Models (faster-whisper small, NLLB-600M int8) download on first run into the
# /models volume; they are never baked into the image.
VOLUME ["/models"]
CMD ["python", "-m", "lyric_worker"]
