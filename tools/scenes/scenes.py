"""Window scenes for MMM-GlassTempest's window layout: 7 conditions x day/night."""
import sys, os
import numpy as np, cv2
sys.path.insert(0, os.path.dirname(__file__))
from render import (W, H, HZ, noise_tex, smooth, mix, col, sky_clouds, land, fog, rain_streaks,
                    drops_on_glass, lightning, finish)

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', '..', 'scenes')
os.makedirs(OUT, exist_ok=True)


def stars(img, seed, n=420):
    rng = np.random.default_rng(seed)
    layer = np.zeros((H, W), np.float32)
    for _ in range(n):
        x, y = rng.integers(0, W), rng.integers(0, int(HZ * 0.92))
        b = rng.uniform(0.15, 1.0) ** 2.2
        layer[y, x] = max(layer[y, x], b)
    layer = cv2.GaussianBlur(layer, (0, 0), 0.6) * 2.2
    yy = np.mgrid[0:H, 0:W][0].astype(np.float32)
    layer *= smooth(HZ, HZ * 0.55, yy)  # fade near the horizon glow
    return np.clip(img + layer[..., None] * col('#F4F6FF'), 0, 1)


def moon(img, x, y, r):
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    d = np.sqrt((xx - x) ** 2 + (yy - y) ** 2)
    glow = np.exp(-d / (r * 3.2)) * 0.32 + np.exp(-d / (r * 1.1)) * 0.25
    img = img + glow[..., None] * col('#BFD0F0')
    disc = smooth(r + 0.8, r - 0.8, d)
    tex = cv2.resize(noise_tex(256, 5, octaves=5, base=6), (W, H))
    face = col('#F3F0E4') * (0.86 + 0.18 * tex[..., None])
    return mix(img, face, disc)


def house_lights(img, seed, n=6):
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    for _ in range(n):
        x, y = rng.uniform(30, W * 0.78), rng.uniform(HZ + 4, HZ + 16)
        d = np.sqrt((xx - x) ** 2 + ((yy - y) * 1.6) ** 2)
        g = np.exp(-d / 5.0) * 0.55 + smooth(2.2, 1.2, d) * 0.9
        img = img + g[..., None] * col('#FFC77A')
    return np.clip(img, 0, 1)


def street_glow(img, x, y, strength=1.0):
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    d = np.sqrt((xx - x) ** 2 + (yy - y) ** 2)
    g = (np.exp(-d / 70) * 0.45 + np.exp(-d / 14) * 0.6) * strength
    return np.clip(img + g[..., None] * col('#FFB866'), 0, 1)


def snowfall(img, seed, n, near=True):
    rng = np.random.default_rng(seed)
    far = np.zeros((H, W), np.float32)
    for _ in range(n):
        x, y = rng.integers(0, W), rng.integers(0, H)
        cv2.circle(far, (int(x), int(y)), int(rng.choice([1, 1, 1, 2])), float(rng.uniform(0.4, 1.0)), -1, cv2.LINE_AA)
    out = img + cv2.GaussianBlur(far, (0, 0), 0.8)[..., None] * 0.75
    if near:  # a few big out-of-focus flakes close to the glass
        big = np.zeros((H, W), np.float32)
        for _ in range(18):
            x, y = rng.integers(0, W), rng.integers(0, H)
            cv2.circle(big, (int(x), int(y)), int(rng.integers(5, 11)), 1.0, -1, cv2.LINE_AA)
        out = out + cv2.GaussianBlur(big, (0, 0), 3.5)[..., None] * 0.35
    return np.clip(out, 0, 1)


def snow_ground(img, seed, tint):
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    n = cv2.resize(noise_tex(512, seed, octaves=6, base=24), (W, H))
    m = smooth(HZ + 12, HZ + 22, yy)
    g = col(tint) * (0.9 + 0.14 * n[..., None])
    return mix(img, g, m * 0.92)


GREEN = dict(tree='#22361F', near='#1B2B17', grassfar='#5E7A3E', grassnear='#3F5A28')
NIGHT = dict(tree='#0C120E', near='#070B08', grassfar='#141C14', grassnear='#0D140D')

DAY = {
    'clear': dict(zenith='#2C6FC4', horizon='#A9CFEF', sun=(400, 62, 22), cover=0.14, cdark='#B9C7D8', clight='#FFFFFF', haze='#B9D3EA', farhaze=0.55, midhaze=0.18, **GREEN),
    'partly_cloudy': dict(zenith='#3C76BE', horizon='#B5D0E8', sun=(430, 74, 18), glow=0.8, cover=0.46, cdark='#8E9DB0', clight='#FBFCFE', haze='#BCD0E2', farhaze=0.55, midhaze=0.2, **GREEN),
    'cloud': dict(zenith='#7C8796', horizon='#B9C1CA', cover=0.93, cdark='#6E7987', clight='#C8CFD7', haze='#B3BBC4', farhaze=0.6, midhaze=0.25, tree='#253427', near='#1C261B', grassfar='#5A6E45', grassnear='#3E5130'),
    'rain': dict(zenith='#4D5866', horizon='#7F8994', cover=1.0, cdark='#3E4855', clight='#86909C', haze='#7F8994', farhaze=0.7, midhaze=0.4, tree='#1E2A22', near='#151D17', grassfar='#3F4F36', grassnear='#2C3A26'),
    'thunderstorm': dict(zenith='#1B2230', horizon='#4A5467', cover=1.0, cdark='#161C27', clight='#4E5A6E', haze='#3C4556', farhaze=0.55, midhaze=0.3, tree='#10170F', near='#0B110B', grassfar='#26331F', grassnear='#1A2416'),
    'fog': dict(zenith='#A7B0B9', horizon='#D3D8DD', cover=0.9, cdark='#A3ACB5', clight='#D8DDE2', opac=0.5, haze='#D2D7DC', farhaze=0.95, midhaze=0.75, tree='#3C4A3E', near='#2E3A31', grassfar='#8E9A86', grassnear='#5D6B50'),
    'snow': dict(zenith='#8E99A8', horizon='#CBD2DA', cover=0.95, cdark='#8D97A4', clight='#D9DEE4', haze='#C9D0D8', farhaze=0.75, midhaze=0.45, tree='#2E3A34', near='#26302A', grassfar='#DDE3EA', grassnear='#C9D1DA'),
}
NIGHTS = {
    'clear': dict(zenith='#050A1A', horizon='#1C2746', cover=0.08, cdark='#141B2C', clight='#3A4766', haze='#1C2746', farhaze=0.35, midhaze=0.1, **NIGHT),
    'partly_cloudy': dict(zenith='#070C1C', horizon='#1E2847', cover=0.42, cdark='#111725', clight='#56627E', haze='#1E2847', farhaze=0.35, midhaze=0.1, **NIGHT),
    'cloud': dict(zenith='#121722', horizon='#2A3140', cover=0.95, cdark='#10141C', clight='#323A4A', haze='#262D3B', farhaze=0.45, midhaze=0.15, **NIGHT),
    'rain': dict(zenith='#0E131C', horizon='#242B38', cover=1.0, cdark='#0C1017', clight='#2B3341', haze='#222937', farhaze=0.55, midhaze=0.25, **NIGHT),
    'thunderstorm': dict(zenith='#0A0E17', horizon='#1E2433', cover=1.0, cdark='#090C13', clight='#252C3B', haze='#1A2030', farhaze=0.5, midhaze=0.2, **NIGHT),
    'fog': dict(zenith='#262B33', horizon='#3E444D', cover=0.9, cdark='#2A3038', clight='#474E58', opac=0.5, haze='#454B54', farhaze=0.9, midhaze=0.7, tree='#151A17', near='#101412', grassfar='#2C332D', grassnear='#1C221D'),
    'snow': dict(zenith='#141A28', horizon='#38415A', cover=0.95, cdark='#1A2030', clight='#4A5470', haze='#323B52', farhaze=0.6, midhaze=0.3, tree='#0E1411', near='#0A0F0C', grassfar='#8A95AE', grassnear='#727D96'),
}
SEEDS = {'clear': 11, 'partly_cloudy': 23, 'cloud': 37, 'rain': 41, 'thunderstorm': 53, 'fog': 67, 'snow': 79}


def save(name, img):
    cv2.imwrite(f'{OUT}/{name}.jpg', (img[..., ::-1] * 255).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, 82, cv2.IMWRITE_JPEG_PROGRESSIVE, 1])


for cond, cfg in DAY.items():
    seed = SEEDS[cond]
    img = sky_clouds(cfg, seed)
    if cond == 'thunderstorm':
        img = lightning(img, 5, 215, 60, HZ + 4)
    img = land(img, cfg, seed)
    if cond == 'snow':
        img = snow_ground(img, seed, '#E4E9EF')
        img = snowfall(img, seed, 700)
    if cond == 'fog':
        img = fog(img, 0.55, '#D6DBE0')
    if cond in ('rain', 'thunderstorm'):
        img = rain_streaks(img, 900, seed, 0.28 if cond == 'rain' else 0.22)
        img = drops_on_glass(img, 150 if cond == 'rain' else 110, seed + 1)
    save(f'{cond}-day', finish(img, seed, vign=0.3 if cond == 'thunderstorm' else 0.22))
    print('day', cond)

for cond, cfg in NIGHTS.items():
    seed = SEEDS[cond] + 100
    sky0 = dict(cfg)
    sky0['cover'] = 0.0
    if cond in ('clear', 'partly_cloudy'):
        base = sky_clouds(sky0, seed)
        base = stars(base, seed)
        base = moon(base, 470, 70, 15)
        # draw clouds over the stars and moon
        cl = sky_clouds(cfg, seed)
        nocl = sky_clouds(sky0, seed)
        dens = np.clip(np.abs(cl - nocl).sum(axis=2) * 3.0, 0, 1)
        img = mix(base, cl, dens)
    else:
        img = sky_clouds(cfg, seed)
    if cond == 'thunderstorm':
        img = lightning(img, 9, 240, 50, HZ + 4)
    img = land(img, cfg, seed)
    if cond in ('clear', 'partly_cloudy', 'cloud', 'rain', 'snow'):
        img = house_lights(img, seed, 5)
    if cond == 'snow':
        img = snow_ground(img, seed, '#7E8AA6')
        img = house_lights(img, seed + 1, 3)
        img = snowfall(img, seed, 600)
    if cond == 'fog':
        img = street_glow(img, 150, HZ - 8, 1.0)
        img = fog(img, 0.5, '#4A515B')
        img = street_glow(img, 150, HZ - 8, 0.35)
    if cond in ('rain', 'thunderstorm'):
        img = street_glow(img, 120, HZ - 4, 0.7)
        img = rain_streaks(img, 900, seed, 0.16)
        img = drops_on_glass(img, 150 if cond == 'rain' else 110, seed + 1)
    save(f'{cond}-night', finish(img, seed, grain=0.02, vign=0.3))
    print('night', cond)
