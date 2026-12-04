# Window layout pictures

`scenes.py` draws the 14 pictures in `scenes/` (7 conditions, day and night) with NumPy and OpenCV:
sky and clouds in perspective, a tree line and lawn, haze, rain on the glass, lightning, fog, snow,
stars and the moon. No photos or downloads are involved.

```bash
pip install numpy opencv-python
python3 tools/scenes/scenes.py            # writes into scenes/
```

`render.py` holds the drawing functions; run on its own it writes a set of test pictures to
`tools/scenes/out/`.
