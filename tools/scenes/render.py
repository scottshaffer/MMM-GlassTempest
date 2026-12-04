import numpy as np, cv2, sys, os

W, H = 696, 392
HZ = int(H * 0.70)  # horizon row
OUT = os.path.join(os.path.dirname(__file__), 'out')
os.makedirs(OUT, exist_ok=True) if __name__ == '__main__' else None


def noise_tex(size, seed, octaves=7, base=4):
    rng = np.random.default_rng(seed)
    t = np.zeros((size, size), np.float32)
    amp, tot = 1.0, 0.0
    for o in range(octaves):
        n = base * 2 ** o
        g = rng.random((n, n)).astype(np.float32)
        g = np.tile(g, (3, 3))
        up = cv2.resize(g, (size * 3, size * 3), interpolation=cv2.INTER_CUBIC)[size:2 * size, size:2 * size]
        t += amp * up
        tot += amp
        amp *= 0.55
    t /= tot
    t = (t - t.min()) / (t.max() - t.min())
    return t


def smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = t[..., None] if np.ndim(t) == 2 else t
    return a * (1 - t) + b * t


def col(h):
    h = h.lstrip('#')
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], np.float32) / 255.0


def sky_clouds(cfg, seed):
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    v = np.clip(yy / HZ, 0, 1)
    sky = mix(np.broadcast_to(col(cfg['zenith']), (H, W, 3)), np.broadcast_to(col(cfg['horizon']), (H, W, 3)), v ** 1.6)
    # sun glow
    if cfg.get('sun'):
        sx, sy, r = cfg['sun']
        d = np.sqrt((xx - sx) ** 2 + (yy - sy) ** 2)
        glow = np.exp(-d / (r * 4)) * 0.55 + np.exp(-d / r) * 0.6
        disc = smooth(r * 0.5, r * 0.42, d)
        sky = sky + glow[..., None] * col('#FFE7B8') * cfg.get('glow', 1.0)
        sky = mix(sky, np.broadcast_to(col('#FFFBEE'), (H, W, 3)), disc * cfg.get('disc', 1.0))
    # perspective cloud layer
    tex = noise_tex(1024, seed)
    tex2 = noise_tex(1024, seed + 7, octaves=5, base=8)
    d = np.clip((HZ - yy) / HZ, 0.02, 1)
    z = 1.0 / d
    X = ((xx - W / 2) * z * cfg.get('cscale', 0.9) + 2000) % 1024
    Z = (z * 260 * cfg.get('cscale', 0.9) + 300) % 1024
    n = cv2.remap(tex, X.astype(np.float32), Z.astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP)
    n2 = cv2.remap(tex2, X.astype(np.float32), Z.astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP)
    n = n * 0.8 + n2 * 0.2
    cov = cfg['cover']
    dens = smooth(1 - cov - 0.08, 1 - cov + 0.12, n)
    # lighting: brighter where density increases toward the top
    nu = cv2.remap(tex, X.astype(np.float32), ((Z - 10) % 1024).astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP)
    light = np.clip(0.55 + (n - nu) * -6.0 + (1 - v) * 0.2, 0, 1)
    ccol = mix(np.broadcast_to(col(cfg['cdark']), (H, W, 3)), np.broadcast_to(col(cfg['clight']), (H, W, 3)), light)
    fade = smooth(0.0, 0.25, d)  # thin out at horizon
    dens = dens * (0.35 + 0.65 * fade)
    sky = mix(sky, ccol, dens * cfg.get('opac', 1.0))
    return sky


def treeline(seed, base_y, height, rough, w=W):
    rng = np.random.default_rng(seed)
    prof = np.zeros(w, np.float32)
    amp = 1.0
    for o in range(6):
        n = 4 * 2 ** o
        g = rng.random(n + 3).astype(np.float32)
        prof += amp * cv2.resize(g[None, :], (w, 1), interpolation=cv2.INTER_CUBIC)[0]
        amp *= rough
    prof = (prof - prof.min()) / (prof.max() - prof.min())
    bumps = np.abs(np.sin(np.linspace(0, w / 9.0, w) + rng.random() * 6)) ** 0.6
    bumps *= cv2.resize(rng.random(w // 6 + 3).astype(np.float32)[None, :], (w, 1), interpolation=cv2.INTER_CUBIC)[0]
    prof = prof * 0.75 + bumps * 0.35
    return base_y - prof * height


def land(img, cfg, seed):
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    haze = col(cfg['haze'])
    # far tree line
    far = treeline(seed, HZ + 2, 12, 0.45)
    m = smooth(-0.5, 0.5, yy - far[None, :])
    img = mix(img, mix(np.broadcast_to(col(cfg['tree']), (H, W, 3)), np.broadcast_to(haze, (H, W, 3)), np.full((H, W), cfg['farhaze'])), m)
    # mid tree line
    mid = treeline(seed + 3, HZ + 14, 24, 0.42)
    m2 = smooth(-0.5, 0.5, yy - mid[None, :])
    tn = noise_tex(512, seed + 11, octaves=6, base=16)
    tn = cv2.resize(tn, (W, H))
    tc = col(cfg['tree']) * (0.75 + 0.5 * tn[..., None])
    img = mix(img, mix(tc, np.broadcast_to(haze, (H, W, 3)), np.full((H, W), cfg['midhaze'])), m2)
    # lawn
    gy = np.clip((yy - (HZ + 14)) / (H - HZ - 14), 0, 1)
    gn = cv2.resize(noise_tex(512, seed + 21, octaves=6, base=32), (W, H))
    grass = mix(np.broadcast_to(col(cfg['grassfar']), (H, W, 3)), np.broadcast_to(col(cfg['grassnear']), (H, W, 3)), gy)
    grass = grass * (0.85 + 0.3 * gn[..., None])
    grass = mix(grass, np.broadcast_to(haze, (H, W, 3)), np.full((H, W), cfg['midhaze'] * 0.6) * (1 - gy))
    below = (yy > mid[None, :] + 1).astype(np.float32)
    lawn_m = smooth(0, 3, yy - (HZ + 12)) * below
    img = mix(img, grass, lawn_m)
    # big near tree on the right, out of focus
    if cfg.get('neartree', True):
        nt = noise_tex(512, seed + 31, octaves=6, base=6)
        nt = cv2.resize(nt, (W, H))
        cx, cy = W * 0.97, H * 0.38
        dd = np.sqrt(((xx - cx) / 1.0) ** 2 + ((yy - cy) / 1.25) ** 2)
        canopy = smooth(150, 110, dd + (nt - 0.5) * 110)
        trunk = (np.abs(xx - W * 0.965) < 9) & (yy > H * 0.5)
        canopy = np.maximum(canopy, trunk.astype(np.float32))
        canopy = cv2.GaussianBlur(canopy, (0, 0), 5)
        leaf = col(cfg['near']) * (0.7 + 0.6 * nt[..., None])
        img = mix(img, leaf, canopy * 0.97)
    return img


def fog(img, amount, colr):
    yy = np.mgrid[0:H, 0:W][0].astype(np.float32)
    n = cv2.resize(noise_tex(512, 99, octaves=5, base=4), (W, H))
    band = np.clip(amount * (0.75 + 0.5 * n) * (0.6 + 0.4 * smooth(H * 0.2, HZ, yy)), 0, 1)
    return mix(img, np.broadcast_to(col(colr), (H, W, 3)), band)


def rain_streaks(img, n, seed, bright=0.35):
    rng = np.random.default_rng(seed)
    layer = np.zeros((H, W), np.float32)
    for _ in range(n):
        x, y = rng.integers(-40, W + 40), rng.integers(-40, H)
        L = rng.integers(12, 34)
        cv2.line(layer, (int(x), int(y)), (int(x - L * 0.22), int(y + L)), float(rng.uniform(0.3, 1.0)), 1, cv2.LINE_AA)
    layer = cv2.GaussianBlur(layer, (0, 0), 0.7)
    return np.clip(img + layer[..., None] * bright, 0, 1)


def drops_on_glass(img, n, seed):
    rng = np.random.default_rng(seed)
    blurred = cv2.GaussianBlur(img, (0, 0), 6)
    out = blurred.copy()
    for _ in range(n):
        r = int(rng.choice([3, 4, 5, 6, 8, 11, 14], p=[.22, .22, .18, .14, .12, .08, .04]))
        x, y = int(rng.integers(0, W)), int(rng.integers(0, H))
        x0, x1, y0, y1 = max(0, x - r), min(W, x + r + 1), max(0, y - r), min(H, y + r + 1)
        if x1 - x0 < 2 or y1 - y0 < 2:
            continue
        yy, xx = np.mgrid[y0:y1, x0:x1]
        d = np.sqrt((xx - x) ** 2 + ((yy - y) * 1.1) ** 2) / r
        m = smooth(1.0, 0.8, d)
        # refraction: drop shows a flipped, shrunk view of the scene
        sx = np.clip(x - (xx - x) * 4, 0, W - 1).astype(int)
        sy = np.clip(y - (yy - y) * 4 - r * 6, 0, H - 1).astype(int)
        ref = img[sy, sx] * 1.05
        rim = smooth(0.7, 1.0, d) * m
        ref = ref * (1 - 0.45 * rim[..., None])
        hl = np.exp(-(((xx - (x - r * 0.35)) ** 2 + (yy - (y - r * 0.4)) ** 2) / (0.06 * r * r + 0.5)))
        ref = ref + hl[..., None] * 0.6
        out[y0:y1, x0:x1] = mix(out[y0:y1, x0:x1], np.clip(ref, 0, 1), m)
    return out


def lightning(img, seed, x0, y0, y1):
    rng = np.random.default_rng(seed)
    layer = np.zeros((H, W), np.float32)

    def bolt(x, y, yend, w, depth):
        while y < yend:
            nx, ny = x + rng.normal(0, 6), y + rng.uniform(5, 11)
            cv2.line(layer, (int(x), int(y)), (int(nx), int(ny)), 1.0, w, cv2.LINE_AA)
            if depth < 2 and rng.random() < 0.12:
                bolt(nx, ny, ny + rng.uniform(15, 40), 1, depth + 1)
            x, y = nx, ny
    bolt(x0, y0, y1, 2, 0)
    glow = cv2.GaussianBlur(layer, (0, 0), 14) * 2.2 + cv2.GaussianBlur(layer, (0, 0), 3)
    c = col('#D9E4FF')
    return np.clip(img + (glow[..., None] * 0.55 + layer[..., None]) * c, 0, 1)


def finish(img, seed, grain=0.022, vign=0.22, reflect=True):
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    d = np.sqrt(((xx - W / 2) / (W / 2)) ** 2 + ((yy - H / 2) / (H / 2)) ** 2)
    img = img * (1 - vign * smooth(0.6, 1.5, d))[..., None]
    if reflect:  # faint diagonal glass reflection
        band = np.exp(-(((xx * 0.55 + yy) - W * 0.42) / 60) ** 2) * 0.05
        img = img + band[..., None]
    rng = np.random.default_rng(seed)
    img = img + rng.normal(0, grain, (H, W, 1)).astype(np.float32)
    return np.clip(img, 0, 1)


def save(name, img):
    bgr = (img[..., ::-1] * 255).astype(np.uint8)
    cv2.imwrite(f'{OUT}/{name}.jpg', bgr, [cv2.IMWRITE_JPEG_QUALITY, 84])


if __name__ == '__main__':
    GREEN = dict(tree='#22361F', near='#1B2B17', grassfar='#5E7A3E', grassnear='#3F5A28')
    
    S = {
        'sunny': dict(zenith='#2C6FC4', horizon='#A9CFEF', sun=(400, 62, 22), cover=0.14, cdark='#B9C7D8', clight='#FFFFFF', haze='#B9D3EA', farhaze=0.55, midhaze=0.18, **GREEN),
        'partly': dict(zenith='#3C76BE', horizon='#B5D0E8', sun=(430, 74, 18), glow=0.8, cover=0.46, cdark='#8E9DB0', clight='#FBFCFE', haze='#BCD0E2', farhaze=0.55, midhaze=0.2, **GREEN),
        'cloudy': dict(zenith='#7C8796', horizon='#B9C1CA', cover=0.93, cdark='#6E7987', clight='#C8CFD7', haze='#B3BBC4', farhaze=0.6, midhaze=0.25, tree='#253427', near='#1C261B', grassfar='#5A6E45', grassnear='#3E5130'),
        'rain': dict(zenith='#4D5866', horizon='#7F8994', cover=1.0, cdark='#3E4855', clight='#86909C', haze='#7F8994', farhaze=0.7, midhaze=0.4, tree='#1E2A22', near='#151D17', grassfar='#3F4F36', grassnear='#2C3A26'),
        'storm': dict(zenith='#1B2230', horizon='#4A5467', cover=1.0, cdark='#161C27', clight='#4E5A6E', haze='#3C4556', farhaze=0.55, midhaze=0.3, tree='#10170F', near='#0B110B', grassfar='#26331F', grassnear='#1A2416'),
        'fog': dict(zenith='#A7B0B9', horizon='#D3D8DD', cover=0.9, cdark='#A3ACB5', clight='#D8DDE2', opac=0.5, haze='#D2D7DC', farhaze=0.95, midhaze=0.75, tree='#3C4A3E', near='#2E3A31', grassfar='#8E9A86', grassnear='#5D6B50', neartree=True),
    }
    
    for name, cfg in S.items():
        seed = {'sunny': 11, 'partly': 23, 'cloudy': 37, 'rain': 41, 'storm': 53, 'fog': 67}[name]
        img = sky_clouds(cfg, seed)
        if name == 'storm':
            img = lightning(img, 5, 215, 60, HZ + 4)
        img = land(img, cfg, seed)
        if name == 'fog':
            img = fog(img, 0.55, '#D6DBE0')
        if name in ('rain', 'storm'):
            img = rain_streaks(img, 900, seed, 0.28 if name == 'rain' else 0.22)
            img = drops_on_glass(img, 150 if name == 'rain' else 110, seed + 1)
        img = finish(img, seed, vign=0.3 if name == 'storm' else 0.22)
        save(name, img)
        print('saved', name)
