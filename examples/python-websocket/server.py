"""Minimal log streaming backend for Logbuch.

Serves a log file over WebSocket: the existing content first, then new lines as they
are appended (tail -f). Each WebSocket message carries one or more complete lines.

    pip install websockets
    python server.py /var/log/syslog --port 8765

Then open index.html in this folder (or point <logbuch-viewer ws="ws://localhost:8765">).
"""

import argparse
import asyncio
from pathlib import Path

import websockets

BATCH_LINES = 500
POLL_SECONDS = 0.1


async def stream_file(websocket, path: Path):
    with path.open("r", encoding="utf-8", errors="replace") as fh:
        # history in batches
        batch = []
        for line in fh:
            batch.append(line.rstrip("\n"))
            if len(batch) >= BATCH_LINES:
                await websocket.send("\n".join(batch))
                batch = []
        if batch:
            await websocket.send("\n".join(batch))

        # follow
        partial = ""
        while True:
            chunk = fh.read()
            if not chunk:
                if path.stat().st_size < fh.tell():  # truncated / rotated
                    fh.seek(0)
                await asyncio.sleep(POLL_SECONDS)
                continue
            text = partial + chunk
            lines = text.split("\n")
            partial = lines.pop()
            if lines:
                await websocket.send("\n".join(lines))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("file", type=Path)
    parser.add_argument("--host", default="localhost")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()

    async def handler(websocket):
        try:
            await stream_file(websocket, args.file)
        except websockets.ConnectionClosed:
            pass

    async def run():
        async with websockets.serve(handler, args.host, args.port):
            print(f"Streaming {args.file} on ws://{args.host}:{args.port}")
            await asyncio.Future()

    asyncio.run(run())


if __name__ == "__main__":
    main()
