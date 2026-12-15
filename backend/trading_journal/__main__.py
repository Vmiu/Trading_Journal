import argparse
import os
from pathlib import Path

import uvicorn

from .app import create_app


def main():
    parser = argparse.ArgumentParser(
        description="Run Trading Journal on this computer only."
    )
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    os.umask(0o077)
    data_dir = Path(
        os.environ.get(
            "TJ_DATA_DIR", Path.home() / "Library/Application Support/Trading Journal"
        )
    )
    uvicorn.run(
        create_app(data_dir, args.port),
        host="127.0.0.1",
        port=args.port,
        access_log=False,
    )


if __name__ == "__main__":
    main()
