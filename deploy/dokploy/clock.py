"""Publish the internal installation's clock status from systemd-timesyncd."""

import datetime
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time


def synchronized(now_us):
    try:
        sync = subprocess.check_output(
            ["timedatectl", "show", "--property=NTPSynchronized", "--value"], timeout=5, text=True
        ).strip()
        message = json.loads(subprocess.check_output([
            "busctl", "--json=short", "get-property", "org.freedesktop.timesync1",
            "/org/freedesktop/timesync1", "org.freedesktop.timesync1.Manager", "NTPMessage",
        ], timeout=5, text=True))
        if sync != "yes" or message["type"] != "(uuuuittayttttbtt)":
            return False
        (leap, _, mode, stratum, _, root_delay, dispersion, _, sent,
         received, transmitted, arrived, ignored, packets, _) = message["data"]
        age = now_us - arrived
        offset = ((received - sent) + (transmitted - arrived)) / 2
        return (leap != 3 and mode == 4 and 1 <= stratum < 16 and packets > 0 and not ignored
                and all(stamp > 0 for stamp in (sent, received, transmitted, arrived))
                and -5_000_000 <= age <= 7_200_000_000
                and abs(offset) <= 1_000_000 and 0 <= dispersion <= 1_000_000
                and root_delay / 2 + dispersion <= 1_000_000)
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        return False


if __name__ == "__main__":
    destination = Path(sys.argv[1])
    now = time.time_ns() // 1_000
    trusted = synchronized(now)
    observed_at = datetime.datetime.fromtimestamp(now / 1_000_000, datetime.timezone.utc)
    with tempfile.NamedTemporaryFile(mode="w", dir=destination.parent, delete=False) as output:
        json.dump({"observedAt": observed_at.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
                   "trusted": trusted}, output)
        os.fchmod(output.fileno(), 0o644)
    os.replace(output.name, destination)
    sys.exit(0 if trusted else "The current NTP sample is outside the internal clock policy")
