"""Disposable browser-test launcher; the production CLI has no test controls."""

import argparse
import json
import os
from datetime import datetime
from pathlib import Path

import uvicorn
from trading_journal.app import create_app
from trading_journal.market import Eodhd

p = argparse.ArgumentParser()
p.add_argument("--port", type=int)
a = p.parse_args()


def clock():
    return datetime.fromisoformat(
        json.loads(Path(os.environ["TJ_TEST_CLOCK"]).read_text())["now"]
    )


app = create_app(
    Path(os.environ["TJ_DATA_DIR"]),
    a.port,
    market_provider=Eodhd(
        os.environ["TJ_TEST_KEY"] or None,
        os.environ["TJ_TEST_PROVIDER"],
        daily_limit=int(os.environ["TJ_TEST_LIMIT"]),
    ),
    market_clock=clock,
)
uvicorn.run(app, host="127.0.0.1", port=a.port, access_log=False)
