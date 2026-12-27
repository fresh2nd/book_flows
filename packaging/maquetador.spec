# -*- mode: python ; coding: utf-8 -*-
import os
from pathlib import Path

ROOT = Path(SPECPATH).parent

datas = [
    (str(ROOT / "ui"), "ui"),
    (str(ROOT / "plantillas"), "plantillas"),
    (str(ROOT / "VERSION"), "."),
]

if (ROOT / "packaging" / "bin").exists():
    datas.append((str(ROOT / "packaging" / "bin"), "bin"))

if (ROOT / "packaging" / "fonts").exists():
    datas.append((str(ROOT / "packaging" / "fonts"), "fonts"))

a = Analysis(
    [str(ROOT / "app.py")],
    pathex=[str(ROOT)],
    binaries=[],
    datas=datas,
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["tkinter", "unittest", "pydoc"],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="MaquetadorEditorial",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,  # Sin ventana negra de consola en Windows
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name="MaquetadorEditorial",
)
