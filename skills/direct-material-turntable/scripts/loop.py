"""Inspect an ordered PNG sequence and an optional extra full-turn frame."""
import argparse
import json
from pathlib import Path
from statistics import median
from PIL import Image, ImageChops, ImageStat


def read(path):
    with Image.open(path) as src:
        if src.format != "PNG":
            raise ValueError("Expected a PNG frame")
        rgba = src.convert("RGBA")
        gray = Image.new("RGB", src.size, (128, 128, 128))
        gray.paste(rgba, mask=rgba.getchannel("A"))
        return gray


def delta(a, b):
    if a.size != b.size:
        raise ValueError("Frame sizes differ")
    return sum(ImageStat.Stat(ImageChops.difference(a, b)).mean) / 3


def inspect(folder, closure=None):
    paths = sorted(folder.glob("*.png"))
    if len(paths) < 3:
        raise ValueError("Need at least three frames")
    if closure and closure.resolve() in {p.resolve() for p in paths}:
        raise ValueError("Store the extra closure frame outside the sequence")
    first = read(paths[0])
    proxy = first.copy()
    proxy.thumbnail((256, 256), Image.Resampling.LANCZOS)
    previous = proxy
    changes = []
    for path in paths[1:]:
        image = read(path)
        if image.size != first.size:
            raise ValueError("Frame sizes differ")
        image.thumbnail((256, 256), Image.Resampling.LANCZOS)
        changes.append(delta(previous, image))
        previous = image
    wrap = delta(previous, proxy)
    typical = median(changes)
    return {"frames": len(paths), "size": first.size, "proxy_size": proxy.size,
            "median_step_rgb_mae": typical, "wrap_rgb_mae": wrap,
            "wrap_over_median": wrap / typical if typical else None,
            "unchanged_steps": changes.count(0), "static_proxy": max(changes) == 0,
            "closure_rgb_mae": delta(first, read(closure)) if closure else None}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("frames", type=Path)
    parser.add_argument("--closure", type=Path)
    args = parser.parse_args()
    print(json.dumps(inspect(args.frames, args.closure), indent=2))
