"""Compare the wrap of a PNG with its interior neighbor jumps, axis by axis."""
import argparse
import json
import math
from pathlib import Path

from PIL import Image


def measure(path):
    with Image.open(path) as src:
        if src.format != "PNG" or min(src.size) < 3 or max(src.size) > 4096:
            raise ValueError("Use a PNG between 3 and 4096 pixels on each axis")
        if src.mode == "P":
            src = src.convert("RGBA")
        bands = src.split()
        w, h = src.size
        columns = [0] * w
        rows = [0] * h
        for band in bands:
            pixels = band.load()
            previous = [pixels[x, h - 1] for x in range(w)]
            for y in range(h):
                row = [pixels[x, y] for x in range(w)]
                for x, value in enumerate(row):
                    columns[x] += abs(value - row[x - 1])
                    rows[y] += abs(value - previous[x])
                previous = row

    def axis(values, samples):
        interior = sorted(values[1:])
        p95 = interior[math.ceil(0.95 * len(interior)) - 1]
        return {"wrap_mean": values[0] / samples, "interior_p95": p95 / samples,
                "above_p95": values[0] > p95}

    return {"file": path.name, "size": [w, h], "u": axis(columns, h * len(bands)),
            "v": axis(rows, w * len(bands))}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paths", nargs="+", type=Path)
    args = parser.parse_args()
    print(json.dumps([measure(path) for path in args.paths], indent=2))
