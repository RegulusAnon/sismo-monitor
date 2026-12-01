#!/usr/bin/env python3
"""
fetch_feeds.py — Baixa as fontes que NÃO liberam CORS e grava JSON estático
que o site lê em data/*.json.

  * Boletins de tsunami (NOAA / tsunami.gov, feeds Atom do PTWC e do NTWC)
  * Terremotos do Centro de Sismologia da USP (SeisComP FDSNWS, formato texto)

Só usa a biblioteca padrão do Python (3.9+). Uso:

    python scripts/fetch_feeds.py --out data

É chamado pela GitHub Action (.github/workflows/deploy.yml) e pelo server.py.
Se uma fonte falhar, os dados anteriores daquela fonte são mantidos e o erro
fica registrado no JSON (o site mostra a fonte como "cache").
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path

USER_AGENT = "SismoMonitor/1.0 (+https://github.com/SEU-USUARIO/sismo-monitor)"
TIMEOUT = 20

TSUNAMI_FEEDS = {
    "PTWC": "https://www.tsunami.gov/events/xml/PHEBAtom.xml",
    "NTWC": "https://www.tsunami.gov/events/xml/PAAQAtom.xml",
}
USP_FDSN = "https://moho.iag.usp.br/fdsnws/event/1/query"

NS = {
    "atom": "http://www.w3.org/2005/Atom",
    "geo": "http://www.w3.org/2003/01/geo/wgs84_pos#",
}
LABELS = ["Category:", "Bulletin Issue Time:", "Preliminary Magnitude:", "Lat/Lon:",
          "Affected Region:", "Note:", "Definition:"]


# ---------------------------------------------------------------------------
# Utilidades
# ---------------------------------------------------------------------------

def http_get(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:  # noqa: S310 (URLs fixas)
        if resp.status == 204:
            return b""
        return resp.read()


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def load_previous(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(path)  # escrita atômica: o servidor nunca entrega um arquivo pela metade


# ---------------------------------------------------------------------------
# Tsunami (tsunami.gov)
# ---------------------------------------------------------------------------

def classify(category: str, titles: str) -> str:
    """Mesma regra do frontend (js/sources/tsunami.js)."""
    c = (category or "").lower()
    if "cancel" in c or re.search(r"cancel", titles or "", re.I):
        return "cancelled"
    for key in ("warning", "threat", "advisory", "watch"):
        if key in c:
            return key
    return "info"


def slice_labels(text: str) -> dict:
    found = sorted(((text.find(l), l) for l in LABELS if text.find(l) >= 0))
    out = {}
    for i, (pos, label) in enumerate(found):
        end = found[i + 1][0] if i + 1 < len(found) else len(text)
        out[label.rstrip(":")] = re.sub(r"\s+", " ", text[pos + len(label):end]).strip()
    return out


def parse_issue_time(s: str) -> str | None:
    m = re.search(r"(\d{4})[.-](\d{2})[.-](\d{2})\s+(\d{2}):(\d{2}):(\d{2})", s or "")
    if not m:
        return None
    return "{}-{}-{}T{}:{}:{}Z".format(*m.groups())


def parse_magnitude(s: str) -> tuple[float | None, str]:
    m = re.search(r"(\d+(?:\.\d+)?)\s*(?:\(([^)]+)\))?", s or "")
    return (float(m.group(1)), m.group(2) or "") if m else (None, "")


def parse_tsunami_atom(xml_bytes: bytes, center: str) -> list[dict]:
    root = ET.fromstring(xml_bytes)
    feed_title = (root.findtext("atom:title", default="", namespaces=NS) or "").strip()
    bulletins = []

    for entry in root.findall("atom:entry", NS):
        title = (entry.findtext("atom:title", default="", namespaces=NS) or "").strip()
        updated = (entry.findtext("atom:updated", default="", namespaces=NS) or "").strip()
        entry_id = (entry.findtext("atom:id", default="", namespaces=NS) or title).strip()
        summary = entry.find("atom:summary", NS)
        text = " ".join(summary.itertext()) if summary is not None else ""
        fields = slice_labels(text)

        lat = lon = None
        try:
            lat = float(entry.findtext("geo:lat", namespaces=NS))
            lon = float(entry.findtext("geo:long", namespaces=NS))
        except (TypeError, ValueError):
            m = re.search(r"(-?\d+(?:\.\d+)?)\s*/\s*(-?\d+(?:\.\d+)?)", fields.get("Lat/Lon", ""))
            if m:
                lat, lon = float(m.group(1)), float(m.group(2))
        if lat is None or lon is None:
            continue

        bulletin_url = ""
        if summary is not None:
            for el in summary.iter():
                if el.tag.endswith("}a") or el.tag == "a":
                    if "bulletin" in "".join(el.itertext()).lower():
                        bulletin_url = el.get("href", "")
                        break
        cap_url = ""
        for link in entry.findall("atom:link", NS):
            link_title = (link.get("title") or "").lower()
            if not bulletin_url and "bulletin" in link_title:
                bulletin_url = link.get("href", "")
            if "cap" in link_title:
                cap_url = link.get("href", "")

        mag, mag_type = parse_magnitude(fields.get("Preliminary Magnitude", ""))
        bulletins.append({
            "id": f"TSU:{center}:{entry_id}",
            "center": center,
            "category": fields.get("Category", ""),
            "level": classify(fields.get("Category", ""), f"{title} {feed_title}"),
            "title": title,
            "messageTitle": feed_title,
            "updated": updated,
            "issueTime": parse_issue_time(fields.get("Bulletin Issue Time", "")) or updated,
            "lat": lat,
            "lon": lon,
            "mag": mag,
            "magType": mag_type,
            "region": fields.get("Affected Region", ""),
            "note": fields.get("Note", ""),
            "bulletinUrl": bulletin_url or "https://www.tsunami.gov/",
            "capUrl": cap_url,
        })
    return bulletins


def update_tsunami(out_dir: Path) -> bool:
    path = out_dir / "tsunami.json"
    previous = load_previous(path)
    prev_by_center: dict[str, list] = {}
    for b in previous.get("bulletins", []):
        prev_by_center.setdefault(b.get("center"), []).append(b)

    feeds_status, bulletins, all_ok = {}, [], True
    for center, url in TSUNAMI_FEEDS.items():
        try:
            items = parse_tsunami_atom(http_get(url), center)
            bulletins.extend(items)
            feeds_status[center] = {"ok": True, "url": url, "count": len(items), "fetched": now_iso()}
        except Exception as exc:  # noqa: BLE001 — qualquer falha mantém o cache
            all_ok = False
            bulletins.extend(prev_by_center.get(center, []))
            feeds_status[center] = {"ok": False, "url": url, "error": str(exc)[:200]}
            print(f"[tsunami] {center}: {exc}", file=sys.stderr)

    any_ok = any(s["ok"] for s in feeds_status.values())
    generated = now_iso() if any_ok else previous.get("generated")  # não "rejuvenesce" um cache velho
    write_json(path, {"generated": generated, "feeds": feeds_status, "bulletins": bulletins})
    return all_ok


# ---------------------------------------------------------------------------
# USP (SeisComP FDSNWS, formato texto)
# ---------------------------------------------------------------------------

def parse_fdsn_text(text: str) -> list[dict]:
    lines = [l for l in text.splitlines() if l.strip()]
    if not lines:
        return []
    header = [h.strip().lower() for h in lines[0].lstrip("#").split("|")]

    def col(prefix: str) -> int:
        return next((i for i, h in enumerate(header) if h.startswith(prefix)), -1)

    idx = {k: col(p) for k, p in {
        "id": "eventid", "time": "time", "lat": "latitude", "lon": "longitude", "depth": "depth",
        "magType": "magtype", "mag": "magnitude", "place": "eventlocationname", "type": "eventtype",
    }.items()}

    events = []
    for line in lines[1:]:
        f = line.split("|")
        get = lambda k: f[idx[k]].strip() if 0 <= idx[k] < len(f) else ""  # noqa: E731
        if re.search(r"explosion|quarry|blast", get("type"), re.I):
            continue
        try:
            t = get("time")
            events.append({
                "id": get("id"),
                "time": t if t.endswith("Z") else t + "Z",
                "lat": float(get("lat")),
                "lon": float(get("lon")),
                "depth": float(get("depth")) if get("depth") else None,
                "mag": float(get("mag")) if get("mag") else None,
                "magType": get("magType"),
                "place": get("place"),
            })
        except ValueError:
            continue
    return events


def update_usp(out_dir: Path, days: int = 7) -> bool:
    path = out_dir / "usp.json"
    start = (datetime.now(timezone.utc) - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%S")
    url = f"{USP_FDSN}?format=text&orderby=time&starttime={start}"
    try:
        events = parse_fdsn_text(http_get(url).decode("utf-8", "replace"))
        write_json(path, {"generated": now_iso(), "ok": True, "source": url, "events": events})
        return True
    except Exception as exc:  # noqa: BLE001
        print(f"[usp] {exc}", file=sys.stderr)
        previous = load_previous(path)
        write_json(path, {"generated": previous.get("generated", now_iso()), "ok": False,
                          "error": str(exc)[:200], "events": previous.get("events", [])})
        return False


# ---------------------------------------------------------------------------

def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", default="data", help="pasta de saída (padrão: data)")
    parser.add_argument("--only", choices=["tsunami", "usp"], help="atualiza só uma fonte")
    args = parser.parse_args()
    out = Path(args.out)

    ok = True
    if args.only in (None, "tsunami"):
        ok &= update_tsunami(out)
    if args.only in (None, "usp"):
        ok &= update_usp(out)
    print(f"[fetch_feeds] {'ok' if ok else 'concluído com falhas (cache mantido)'} → {out.resolve()}")
    return 0  # nunca derruba o deploy: o site continua no ar com o cache


if __name__ == "__main__":
    sys.exit(main())
