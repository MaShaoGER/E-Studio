"""Local E Studio server with zero-PyTorch ONNX AI stem separation API."""
from __future__ import annotations

import argparse
from functools import partial
import hashlib
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import io
import json
from pathlib import Path
import re
import threading
import time

import soundfile as sf

from stems import STEM_ORDER, model_ready, separate_audio

ROOT = Path(__file__).resolve().parent
CACHE_DIR = ROOT / ".cache" / "stems"
_SEP_LOCK = threading.Lock()
_STEM_RE = re.compile(r"^/api/stems/([0-9a-f]{16,64})/(drums|bass|vocals|other)\.wav$")


class StudioHandler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args) -> None:
        pass

    def _send_json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self) -> None:
        if self.path.endswith(".html") or self.path == "/":
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self) -> None:
        if self.path == "/api/capabilities":
            self._send_json(
                HTTPStatus.OK,
                {
                    "aiStems": True,
                    "modelReady": model_ready(),
                    "stems": ["drums", "bass", "vocals", "other"],
                },
            )
            return

        m = _STEM_RE.match(self.path.split("?", 1)[0])
        if m:
            key, stem = m.group(1), m.group(2)
            wav_path = CACHE_DIR / key / f"{stem}.wav"
            if not wav_path.is_file():
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Stem not found"})
                return
            data = wav_path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "max-age=3600")
            self.end_headers()
            self.wfile.write(data)
            return

        super().do_GET()

    def do_POST(self) -> None:
        if self.path.split("?", 1)[0] != "/api/separate":
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Unknown endpoint"})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 44 or length > 256 * 1024 * 1024:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid audio payload size"})
                return
            body = self.rfile.read(length)
            key = hashlib.sha256(body).hexdigest()[:32]
            out_dir = CACHE_DIR / key

            t0 = time.perf_counter()
            cached = all((out_dir / f"{s}.wav").is_file() for s in STEM_ORDER)
            if not cached:
                audio, sr = sf.read(io.BytesIO(body), dtype="float32", always_2d=True)
                with _SEP_LOCK:
                    if not all((out_dir / f"{s}.wav").is_file() for s in STEM_ORDER):
                        stems = separate_audio(audio, sr, providers=["CPUExecutionProvider"])
                        out_dir.mkdir(parents=True, exist_ok=True)
                        for s, data in stems.items():
                            tmp = out_dir / f"{s}.wav.part"
                            sf.write(tmp, data, sr, subtype="PCM_16", format="WAV")
                            tmp.replace(out_dir / f"{s}.wav")

            self._send_json(
                HTTPStatus.OK,
                {
                    "key": key,
                    "cached": cached,
                    "elapsed_s": round(time.perf_counter() - t0, 2),
                    "stems": {s: f"/api/stems/{key}/{s}.wav" for s in ("drums", "bass", "vocals", "other")},
                },
            )
        except Exception as exc:
            self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8766)
    args = parser.parse_args()

    handler = partial(StudioHandler, directory=str(ROOT))
    server = ThreadingHTTPServer((args.host, args.port), handler)
    print(f"E Studio server listening at http://{args.host}:{args.port}/E-Studio.html", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
