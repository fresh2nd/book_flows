#!/usr/bin/env python3
"""Consulta los informes de error de Maquetia almacenados en Cloudflare KV."""

from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ENV_FILE = ROOT / ".env.local"
ENDPOINT = "https://maquetia-logs.visparra.workers.dev/reports"


def load_token() -> str:
    if not ENV_FILE.exists():
        sys.exit(f"Error: falta {ENV_FILE} con MAQUETIA_ADMIN_TOKEN.")
    for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
        if line.startswith("MAQUETIA_ADMIN_TOKEN="):
            return line.split("=", 1)[1].strip()
    sys.exit(f"Error: no se encontró MAQUETIA_ADMIN_TOKEN en {ENV_FILE}.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Ver informes de error de Maquetia (Cloudflare KV)")
    parser.add_argument("-n", "--limit", type=int, default=10, help="Número de informes a mostrar (defecto: 10)")
    parser.add_argument("--os", dest="os_filter", default="", help="Filtrar por SO (ej. windows, linux)")
    parser.add_argument("--raw", action="store_true", help="Mostrar JSON completo")
    args = parser.parse_args()

    token = load_token()
    req = urllib.request.Request(
        ENDPOINT,
        headers={"Authorization": f"Bearer {token}", "User-Agent": "MaquetiaLogsCLI/1.0"},
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    reports = data.get("reports", [])
    if args.os_filter:
        reports = [r for r in reports if r.get("os", "").lower() == args.os_filter.lower()]
    reports = reports[: args.limit]

    if args.raw:
        print(json.dumps(reports, ensure_ascii=False, indent=2))
        return

    if not reports:
        print("No hay informes de error registrados.")
        return

    for r in reports:
        print("=" * 72)
        print(f"ID:      {r.get('id')}")
        print(f"Fecha:   {r.get('received_at')}  |  v{r.get('version')} ({r.get('os')}/{r.get('arch')})")
        print(f"Acción:  {r.get('action')}")
        print(f"Error:\n{r.get('error', '').strip()}")
        log_tail = (r.get("log_tail") or "").strip()
        if log_tail:
            print(f"\nÚltimas líneas del log:\n{log_tail}")
    print("=" * 72)
    print(f"Mostrando {len(reports)} de {data.get('count', len(reports))} informes.")


if __name__ == "__main__":
    main()
