FROM python:3.11-slim

# TODO: browser/playwright install steps are intentionally NOT included yet.
# The /session/refresh endpoint needs a real browser for Scrapling's
# StealthyFetcher. When that path is deployed, add the browser runtime here
# (e.g. `pip install playwright && playwright install chromium` or Scrapling's
# own installer). The plain /fetch path never needs a browser.

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    SIDECAR_PORT=8080

WORKDIR /app

COPY pyproject.toml ./
COPY app ./app

RUN pip install --no-cache-dir .

EXPOSE 8080

CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port \"${SIDECAR_PORT}\""]
