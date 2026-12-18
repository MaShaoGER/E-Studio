"""Build E Studio CEP extension (zero third-party Python dependencies)."""
from __future__ import annotations

import argparse
import io
import os
from pathlib import Path
import re
import shutil
import tarfile
import urllib.request

ORT_VERSION = "1.18.0"
ORT_URLS = (
    f"https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-{ORT_VERSION}.tgz",
    f"https://registry.npmmirror.com/onnxruntime-web/-/onnxruntime-web-{ORT_VERSION}.tgz",
)
ORT_FILES = (
    "ort.wasm.min.js",
    "ort-wasm-simd.wasm",
    "ort-wasm.wasm",
)


def ensure_ort_vendor(root: Path) -> Path:
    vendor = root / ".cache" / "vendor" / f"ort-{ORT_VERSION}"
    if all((vendor / name).is_file() and (vendor / name).stat().st_size > 0 for name in ORT_FILES):
        return vendor

    vendor.mkdir(parents=True, exist_ok=True)
    last_err: Exception | None = None
    tgz_bytes: bytes | None = None
    for url in ORT_URLS:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "E-Studio-Build/1.0"})
            with urllib.request.urlopen(req, timeout=120) as resp:
                tgz_bytes = resp.read()
            break
        except Exception as exc:
            last_err = exc
    if tgz_bytes is None:
        raise RuntimeError(f"Failed to download onnxruntime-web {ORT_VERSION}: {last_err}")

    with tarfile.open(fileobj=io.BytesIO(tgz_bytes), mode="r:gz") as tf:
        for name in ORT_FILES:
            member = tf.getmember(f"package/dist/{name}")
            extracted = tf.extractfile(member)
            if extracted is None:
                raise RuntimeError(f"Missing package/dist/{name} in onnxruntime-web archive")
            tmp = vendor / f"{name}.part"
            tmp.write_bytes(extracted.read())
            tmp.replace(vendor / name)
    return vendor


def render_app_js(studio: Path) -> str:
    app = (studio / "app.js").read_text(encoding="utf-8")
    for key, filename in (("RENDER", "render.js"), ("EDITOR", "editor.js"), ("NAV", "nav.js")):
        app = app.replace("@" + key + "@", (studio / filename).read_text(encoding="utf-8"))
    return app


def read_manifest_version(manifest_path: Path) -> str:
    text = manifest_path.read_text(encoding="utf-8")
    m = re.search(r'ExtensionBundleVersion="([^"]+)"', text)
    if not m:
        raise RuntimeError(f"Missing ExtensionBundleVersion in {manifest_path}")
    return m.group(1)


def render_panel_html(here: Path, studio: Path, version: str) -> str:
    html = (studio / "index.in").read_text(encoding="utf-8")
    html = html.replace("@PANEL_CSS@", (here / "panel.css").read_text(encoding="utf-8"))
    html = html.replace("@PANEL_HTML@", (here / "panel.html").read_text(encoding="utf-8"))
    html = html.replace("@ENGINE@", (studio / "engine.js").read_text(encoding="utf-8"))
    html = html.replace("@PREVIEW@", (studio / "preview.js").read_text(encoding="utf-8"))
    html = html.replace("@APP@", render_app_js(studio))
    panel_scripts = "\n".join(
        (here / name).read_text(encoding="utf-8")
        for name in ("pcm.js", "cache.js", "settings.js", "stems.js", "panel.js")
    )
    html = html.replace("@PANEL_SCRIPTS@", f"<script>\n{panel_scripts}\n</script>")
    return html.replace("@APP_VERSION@", version)


def build(dist: bool = False) -> Path:
    here = Path(__file__).resolve().parent
    root = here.parent
    studio = root / "studio"
    vendor = ensure_ort_vendor(root)

    out = root / ".cache" / "E-Studio-CEP"
    (out / "CSXS").mkdir(parents=True, exist_ok=True)
    (out / "vendor").mkdir(parents=True, exist_ok=True)
    shutil.copyfile(here / "manifest.xml", out / "CSXS" / "manifest.xml")
    for name in ORT_FILES:
        shutil.copyfile(vendor / name, out / "vendor" / name)

    host = (here / "bridge.jsx").read_text(encoding="utf-8")
    for name in ("audio", "markers"):
        host = host.replace("// @" + name.upper() + "@", (here / f"{name}.jsx").read_text(encoding="utf-8"))
    version = read_manifest_version(here / "manifest.xml")
    (out / "host.jsx").write_text(host, encoding="utf-8")
    (out / "index.html").write_text(render_panel_html(here, studio, version), encoding="utf-8")

    if dist:
        dist_dir = root / "dist" / "E-Studio"
        if dist_dir.exists():
            shutil.rmtree(dist_dir)
        dist_dir.mkdir(parents=True, exist_ok=True)
        shutil.copytree(out, dist_dir / "com.legendaryshao.estudio")
        mac_install = dist_dir / "install-mac.command"
        shutil.copyfile(here / "install-mac.command", mac_install)
        os.chmod(mac_install, 0o755)
        shutil.copyfile(here / "install-win.bat", dist_dir / "install-win.bat")
        for doc_name in ("README.md", "LICENSE"):
            src_doc = root / doc_name
            if src_doc.is_file():
                shutil.copyfile(src_doc, dist_dir / doc_name)
        print(dist_dir)

    print(out)
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", action="store_true", help="Also assemble distributable package under dist/E-Studio")
    args = parser.parse_args()
    build(dist=args.dist)


if __name__ == "__main__":
    main()
