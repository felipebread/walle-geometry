"""Entry point of the extractor.

    py -I extractor/main.py check

`-I` keeps Python from importing code out of the current folder or user site-packages while it
reads game files, so this file adds its own folder to the import path explicitly.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from asobo_viewer.cli import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
