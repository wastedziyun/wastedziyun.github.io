#!/usr/bin/env python3
"""Tiny local preview server with HTTP Range support.

Python's basic http.server does not advertise byte ranges, which stops
Chrome from seeking inside audio and video files while they stream. This
server adds the small amount of Range handling that the portfolio needs.

Usage:
    python serve.py [port]
Then open http://127.0.0.1:8080/ (or the port you passed).
"""

from __future__ import annotations

import os
import re
import shutil
import sys
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


ROOT = Path(__file__).resolve().parent
RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")


class RangeHandler(SimpleHTTPRequestHandler):
    """Serve this folder with single byte-range requests (206 responses)."""

    server_version = "PortfolioPreview/1.0"
    range_length: int | None = None

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def _send_headers(self, status: int, path: Path, length: int, *, head_only: bool = False) -> None:
        self.send_response(status)
        self.send_header("Content-Type", self.guess_type(str(path)))
        self.send_header("Content-Length", str(length))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()

    def send_head(self):
        self.range_length = None
        raw_path = self.path.split("?", 1)[0].split("#", 1)[0]
        path = Path(self.translate_path(raw_path)).resolve()
        try:
            path.relative_to(ROOT.resolve())
        except ValueError:
            self.send_error(HTTPStatus.FORBIDDEN)
            return None
        if path.is_dir():
            index = path / "index.html"
            if index.is_file():
                path = index
            else:
                self.send_error(HTTPStatus.NOT_FOUND)
                return None
        if not path.is_file():
            self.send_error(HTTPStatus.NOT_FOUND)
            return None

        size = path.stat().st_size
        start, end = 0, size - 1
        status = HTTPStatus.OK
        header = self.headers.get("Range")
        if header:
            match = RANGE_RE.match(header.strip())
            if not match or (not match.group(1) and not match.group(2)):
                self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                self.send_header("Content-Range", f"bytes */{size}")
                self.end_headers()
                return None
            left, right = match.group(1), match.group(2)
            if left:
                start = int(left)
                end = int(right) if right else size - 1
            else:
                suffix = min(int(right), size)
                start = size - suffix
            end = min(end, size - 1)
            if start >= size or start > end:
                self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                self.send_header("Content-Range", f"bytes */{size}")
                self.end_headers()
                return None
            status = HTTPStatus.PARTIAL_CONTENT

        stream = path.open("rb")
        if status == HTTPStatus.PARTIAL_CONTENT:
            stream.seek(start)
            length = end - start + 1
            self.range_length = length
            self.send_response(status)
            self.send_header("Content-Type", self.guess_type(str(path)))
            self.send_header("Content-Length", str(length))
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
        else:
            self._send_headers(status, path, size)
        return stream

    def copyfile(self, source, outputfile):
        try:
            if self.range_length is None:
                shutil.copyfileobj(source, outputfile)
                return
            remaining = self.range_length
            while remaining > 0:
                chunk = source.read(min(64 * 1024, remaining))
                if not chunk:
                    break
                outputfile.write(chunk)
                remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            # Browsers routinely cancel an in-flight media range request when
            # the viewer seeks, switches pages or closes the tab. That is a
            # normal client-side cancel, not a preview-server failure.
            return

    def do_OPTIONS(self):
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Allow", "GET, HEAD, OPTIONS")
        self.end_headers()


def main() -> None:
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    server = ThreadingHTTPServer(("127.0.0.1", port), RangeHandler)
    print(f"Portfolio preview: http://127.0.0.1:{port}/")
    print(f"Serving: {ROOT}")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
