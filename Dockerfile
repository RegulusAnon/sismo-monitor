# Imagem mínima: Python (só biblioteca padrão) servindo o site + feeds atualizados.
#   docker build -t sismo-monitor .
#   docker run --rm -p 8080:8080 sismo-monitor
FROM python:3.12-slim

WORKDIR /app
COPY index.html LICENSE server.py ./
COPY css ./css
COPY js ./js
COPY assets ./assets
COPY data ./data
COPY scripts ./scripts

ENV HOST=0.0.0.0 \
    PORT=8080 \
    REFRESH_SECONDS=60 \
    PYTHONUNBUFFERED=1

RUN useradd --create-home app && chown -R app /app/data
USER app

EXPOSE 8080
CMD ["python", "server.py"]
