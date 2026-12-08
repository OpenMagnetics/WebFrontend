#!/usr/bin/env python3
"""Print the crontab line that would run the Qarlos Web loop. It NEVER installs anything.

Adding it is Alf's decision: copy the printed line into `crontab -e` yourself.

  install_cron.py                       # every 4 h, one iteration, report only
  install_cron.py --every 6 --file      # every 6 h, file tickets and comment state changes
  install_cron.py --no-mas-check        # while plain vite is refused by the MAS drift check
"""
import argparse
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--every", type=int, default=4, help="hours between runs (1-23)")
    ap.add_argument("--count", type=int, default=0, help="scenarios per round (0 = loop.py's default)")
    ap.add_argument("--file", action="store_true", help="add --file (tickets and comments)")
    ap.add_argument("--no-mas-check", action="store_true", help="add --no-mas-check")
    a = ap.parse_args()
    if not 1 <= a.every <= 23:
        sys.exit("--every must be 1-23 hours")
    flags = " --iterations 1"
    if a.count:
        flags += f" --count {a.count}"
    if a.no_mas_check:
        flags += " --no-mas-check"
    if a.file:
        flags += " --file"
    line = (f"0 */{a.every} * * * cd {HERE} && /usr/bin/python3 loop.py{flags} "
            ">> ~/.qarlos-web/cron.log 2>&1")
    print(line)
    print("# Not installed. To install it yourself: crontab -e, paste the line above, and make sure "
          "~/.qarlos-web exists.", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
