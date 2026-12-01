#!/usr/bin/env python3
"""
server.py — Servidor local opcional (só biblioteca padrão).

Serve o site estático, oferece um proxy CORS restrito (/proxy?url=…, usado
para tsunami.gov e batimetria GEBCO) e mantém data/tsunami.json e data/usp.json frescos:
quando o navegador pede um desses arquivos e ele tem mais de REFRESH_SECONDS,
o servidor baixa as fontes de novo antes de responder. Assim, rodando
localmente ou em Docker, os alertas de tsunami chegam em ~1 minuto
(no GitHub Pages dependem do agendamento da GitHub Action).

    python server.py            # http://localhost:8080
    PORT=9000 python server.py
"""

from __future__ import annotations

import os
import sys
import threading
import time
import urllib.parse
import urllib.request
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
REFRESH_SECONDS = int(os.environ.get("REFRESH_SECONDS", "60"))
PORT = int(os.environ.get("PORT", "8080"))
HOST = os.environ.get("HOST", "127.0.0.1")

sys.path.insert(0, str(ROOT / "scripts"))
import fetch_feeds  # noqa: E402

_locks = {"tsunami": threading.Lock(), "usp": threading.Lock()}
_last = {"tsunami": 0.0, "usp": 0.0}


def ensure_fresh(name: str) -> None:
    """Atualiza a fonte se o cache estiver velho (uma requisição por vez)."""
    if time.time() - _last[name] < REFRESH_SECONDS:
        return
    with _locks[name]:
        if time.time() - _last[name] < REFRESH_SECONDS:
            return
        (fetch_feeds.update_tsunami if name == "tsunami" else fetch_feeds.update_usp)(DATA)
        _last[name] = time.time()


# ---------------------------------------------------------------------------
# Proxy CORS embutido (o frontend o detecta sozinho via /proxy/ping).
# Só repassa os hosts abaixo: não é um proxy aberto.
# ---------------------------------------------------------------------------
PROXY_HOSTS = {"www.tsunami.gov", "tsunami.gov", "moho.iag.usp.br", "api.opentopodata.org"}
PROXY_CACHE_SECONDS = 30
_proxy_cache: dict[str, tuple[float, bytes, str]] = {}
_proxy_lock = threading.Lock()


def proxy_fetch(url: str) -> tuple[bytes, str]:
    """Baixa a URL (com cache curto) e devolve (conteúdo, content-type)."""
    now = time.time()
    with _proxy_lock:
        hit = _proxy_cache.get(url)
        if hit and now - hit[0] < PROXY_CACHE_SECONDS:
            return hit[1], hit[2]
    req = urllib.request.Request(url, headers={"User-Agent": fetch_feeds.USER_AGENT})
    with urllib.request.urlopen(req, timeout=fetch_feeds.TIMEOUT) as resp:  # noqa: S310 (hosts na lista)
        body = resp.read()
        ctype = resp.headers.get("Content-Type", "application/octet-stream")
    with _proxy_lock:
        _proxy_cache[url] = (now, body, ctype)
        if len(_proxy_cache) > 500:  # evita crescer sem limite
            _proxy_cache.pop(next(iter(_proxy_cache)))
    return body, ctype


class Handler(SimpleHTTPRequestHandler):
    def send_body(self, status: int, body: bytes, ctype: str = "text/plain; charset=utf-8") -> None:
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def handle_proxy(self, query: str) -> None:
        target = urllib.parse.parse_qs(query).get("url", [""])[0]
        parsed = urllib.parse.urlparse(target)
        if parsed.scheme != "https" or parsed.hostname not in PROXY_HOSTS:
            self.send_body(403, "Host não permitido".encode())
            return
        try:
            body, ctype = proxy_fetch(target)
            self.send_body(200, body, ctype)
        except Exception as exc:  # noqa: BLE001
            self.send_body(502, f"Falha no proxy: {exc}".encode())

    def do_GET(self):  # noqa: N802
        path, _, query = self.path.partition("?")
        if path == "/proxy/ping":
            self.send_body(200, b"sismo-proxy")
            return
        if path == "/proxy":
            self.handle_proxy(query)
            return
        if path == "/data/tsunami.json":
            ensure_fresh("tsunami")
        elif path == "/data/usp.json":
            ensure_fresh("usp")
        super().do_GET()

    def end_headers(self):
        if self.path.split("?", 1)[0].startswith("/data/"):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):  # logs mais curtos
        sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))


def main() -> None:
    server = ThreadingHTTPServer((HOST, PORT), partial(Handler, directory=str(ROOT)))
    print(f"Sismo Monitor em http://{'localhost' if HOST in ('127.0.0.1', '0.0.0.0') else HOST}:{PORT}  (Ctrl+C para sair)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
