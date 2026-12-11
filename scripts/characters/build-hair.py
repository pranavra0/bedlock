"""Build the sculpted anime hair library from the pilot heads.

    python3 scripts/characters/build-hair.py public/models

Reads pilot.glb and pilot-b.glb (the VRoid-derived bodies from
build-anime-pilots.py) and writes hair.glb. Every style is solid, closed
geometry with no texture, in the head bone's frame and fitted to body A's head,
as the runtime expects (apps/client/character/outfit/hair.ts):

- A shell over the skull, sized to the larger of the two heads, which is divided
  around the head into a few large locks. Each lock is creased along its edges and its
  ridge so that it shades as flat planes, and the hem gives each lock a sculpted tip.
  The fringe, the side locks and the back are all one surface, so the ink line
  follows a single silhouette.
- Blades for the pieces that leave the head, such as ponytails and locks swept
  across the fringe. A blade is a solid with a diamond cross-section that tapers
  to a point.

Attributes besides position and normal:
- `_TIP` runs from 0 at the scalp to 1 at the ends, for the root-to-tip dye.
- `_SHINE` is a tent field over the highlight band; the shader cuts it at 0.5,
  which gives sharp, angular highlight shapes.
- `_INK` holds welded smooth normals. The outline hull is extruded along them,
  so it does not crack open at the creases.
Primitives named `Tie` are hair ties; the runtime paints them in the tip colour.
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
from gltf import Gltf, Writer  # noqa: E402

out_dir = sys.argv[1]

# Head frame: x is the pilot's left, y is up and z is forward, in metres from the head bone.
CENTER = np.array([0.0, 0.098, 0.0])
TURNS = np.radians


# Head envelope -------------------------------------------------------------

def head_points(path, scale):
    """Points sampled over the triangles that the head bone carries, relative to the head bone."""
    g = Gltf(path)
    skin = g.json['skins'][0]
    head = skin['joints'].index(g.node('Head'))
    bone = g.world(g.node('Head'))[:3, 3]
    primitive = g.json['meshes'][0]['primitives'][0]
    p = g.accessor(primitive['attributes']['POSITION']) - bone
    weight = ((g.accessor(primitive['attributes']['JOINTS_0']) == head)
              * g.accessor(primitive['attributes']['WEIGHTS_0'])).sum(1)
    tris = g.accessor(primitive['indices']).reshape(-1, 3)
    tris = tris[(weight[tris] > 0.5).all(1)]
    samples = [p[tris].mean(1)]
    for a, b in [(0.7, 0.15), (0.15, 0.7), (0.15, 0.15)]:
        samples.append(p[tris[:, 0]] * a + p[tris[:, 1]] * b + p[tris[:, 2]] * (1 - a - b))
    samples.append(p[np.unique(tris)])
    return np.concatenate(samples) * scale


def face_width(path):
    return next(n['extras']['faceWidth'] for n in Gltf(path).nodes if n.get('extras', {}).get('faceWidth'))


class Envelope:
    """The skull's outer radius from CENTER, on a polar grid, taken as the furthest head point in a narrow cone."""

    def __init__(self, points):
        rel = points - CENTER
        radius = np.linalg.norm(rel, axis=1)
        unit = rel / radius[:, None]
        self.thetas = np.radians(np.arange(0, 181, 3.0))
        self.phis = np.radians(np.arange(-180, 181, 3.0))
        grid = np.zeros((len(self.thetas), len(self.phis)))
        cone = np.cos(np.radians(9))
        for i, theta in enumerate(self.thetas):
            dirs = direction(np.full(len(self.phis), theta), self.phis)
            along = unit @ dirs.T
            reach = np.where(along > cone, radius[:, None] * along, 0)
            grid[i] = reach.max(0)
        # Below the jaw the cone finds nothing; carry the last radius down.
        for i in range(1, len(self.thetas)):
            grid[i] = np.where(grid[i] < 0.03, grid[i - 1], grid[i])
        # Close the envelope: spread each radius over its neighbours, then soften. The hair rounds over the ears
        # and the brow ridge in one gentle swell instead of following each bump.
        from scipy.ndimage import gaussian_filter, grey_dilation
        wrapped = np.concatenate([grid[:, -61:-1], grid, grid[:, 1:61]], 1)
        wrapped = grey_dilation(wrapped, size=(5, 5), mode='nearest')
        wrapped = gaussian_filter(wrapped, sigma=(2.5, 3.0), mode='nearest')
        self.grid = np.maximum(wrapped[:, 60:-60], grid - 0.003)

    def __call__(self, theta, phi):
        phi = (phi + np.pi) % (2 * np.pi) - np.pi
        ti = np.clip(theta / np.radians(3), 0, len(self.thetas) - 1.001)
        pi = np.clip((phi + np.pi) / np.radians(3), 0, len(self.phis) - 1.001)
        t0, p0 = np.floor(ti).astype(int), np.floor(pi).astype(int)
        ft, fp = ti - t0, pi - p0
        g = self.grid
        return ((g[t0, p0] * (1 - fp) + g[t0, p0 + 1] * fp) * (1 - ft)
                + (g[t0 + 1, p0] * (1 - fp) + g[t0 + 1, p0 + 1] * fp) * ft)


def direction(theta, phi):
    """Polar angle from straight up and azimuth from the face (+z) toward the pilot's left (+x)."""
    return np.stack([np.sin(theta) * np.sin(phi), np.cos(theta), np.sin(theta) * np.cos(phi)], -1)


# Shell ---------------------------------------------------------------------

def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def profile(env, phi, style, hem_y, kick, curl, bulge, sweep_out):
    """Dense polyline from the crown down one azimuth to the hem: over the skull, then falling."""
    # Where the hair leaves the skull and falls: a polar angle, or (azimuth from the face, angle) pairs.
    leave = style.get('leave', 98)
    if not np.isscalar(leave):
        leave = np.interp(abs(np.degrees((phi + np.pi) % (2 * np.pi) - np.pi)), *zip(*leave))
    leave = TURNS(leave)
    thetas = np.linspace(0, leave, 60)
    vol = style['volume']
    lift = vol['base'] + vol['crown'] * np.cos(thetas) ** 2 * (0.6 + 0.4 * np.clip(-np.cos(phi), 0, 1)) \
        + vol['back'] * np.clip(-np.cos(phi), 0, 1) * np.sin(thetas) ** 2
    lift += vol.get('sides', 0) * np.sin(thetas) ** 4 * np.abs(np.sin(phi))
    front = np.clip(np.cos(phi), 0, 1) ** 2
    lift += vol.get('brow', 0) * front ** 2 * smoothstep(TURNS(55), TURNS(95), thetas)
    arc = CENTER + direction(thetas, np.full_like(thetas, phi)) * (env(thetas, np.full_like(thetas, phi)) + lift)[:, None]
    end = arc[-1]
    out = np.array([np.sin(phi), 0, np.cos(phi)])
    drop = np.linspace(0, 0.45, 50)[1:]
    fall = np.repeat(end[None], len(drop), 0)
    fall[:, 1] -= drop
    tuck = style.get('tuck', 0.0) * np.abs(np.sin(phi)) ** 0.5
    fall -= out * (tuck * smoothstep(0, 0.08, drop))[:, None]
    line = np.concatenate([arc, fall])
    # Cut at the hem height.
    below = np.nonzero(line[:, 1] < hem_y)[0]
    below = below[below > 3]
    if len(below):
        k = below[0]
        a, b = line[k - 1], line[k]
        f = (a[1] - hem_y) / max(a[1] - b[1], 1e-9)
        line = np.concatenate([line[:k], [a + (b - a) * f]])
    length = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))])
    v = length / length[-1]
    # Lock shaping grows in over the upper part of the head and outward toward the hem.
    grow = smoothstep(0.08, 0.4, v)
    rad = line - CENTER
    rad[:, 1] *= 0.35
    rad /= np.maximum(np.linalg.norm(rad, axis=1, keepdims=True), 1e-9)
    line = line + rad * (bulge * grow + kick * v ** 3 + sweep_out * v ** 2)[:, None]
    # Curl swings the lower part sideways around the head.
    side = np.array([np.cos(phi), 0, -np.sin(phi)])
    line = line + side * (curl * v ** 2)[:, None]
    return line, v


def resample(line, v, fractions):
    return np.stack([np.interp(fractions, v, line[:, k]) for k in range(3)], -1)


class Mesh:
    def __init__(self):
        self.p, self.n, self.tip, self.shine, self.tris = [], [], [], [], []
        self.count = 0

    def patch(self, grid, tip, shine, flip=False, smooth_rows=True):
        """A grid of points (rows x columns) with its own smooth normals; collapsed points make fans."""
        rows, cols = grid.shape[:2]
        base = self.count
        index = lambda r, c: base + r * cols + c  # noqa: E731
        tris = []
        for r in range(rows - 1):
            for c in range(cols - 1):
                a, b, cc, d = index(r, c), index(r, c + 1), index(r + 1, c + 1), index(r + 1, c)
                for t in ((a, d, cc), (a, cc, b)):
                    tris.append(t[::-1] if flip else t)
        points = grid.reshape(-1, 3)
        tris = np.array(tris)
        local = tris - base
        area = np.cross(points[local[:, 1]] - points[local[:, 0]], points[local[:, 2]] - points[local[:, 0]])
        keep = np.linalg.norm(area, axis=1) > 1e-10
        tris, local, area = tris[keep], local[keep], area[keep]
        normals = np.zeros_like(points)
        for corner in range(3):
            np.add.at(normals, local[:, corner], area)
        # Points of a collapsed row (the crown) share one normal.
        flat = points.reshape(rows, cols, 3)
        nflat = normals.reshape(rows, cols, 3)
        for r in range(rows):
            if np.ptp(flat[r], axis=0).max() < 1e-7:
                nflat[r] = nflat[r].sum(0)
        normals = nflat.reshape(-1, 3)
        normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-12)
        self.p.append(points)
        self.n.append(normals)
        self.tip.append(np.asarray(tip, float).reshape(-1))
        self.shine.append(np.asarray(shine, float).reshape(-1))
        self.tris.append(tris)
        self.count += len(points)

    def arrays(self):
        p = np.concatenate(self.p)
        n = np.concatenate(self.n)
        tris = np.concatenate(self.tris)
        # Welded, area-weighted normals for the ink hull.
        key = np.round(p / 2e-4).astype(np.int64)
        _, weld = np.unique(key, axis=0, return_inverse=True)
        weld = weld.reshape(-1)
        face = np.cross(p[tris[:, 1]] - p[tris[:, 0]], p[tris[:, 2]] - p[tris[:, 0]])
        acc = np.zeros((weld.max() + 1, 3))
        for corner in range(3):
            np.add.at(acc, weld[tris[:, corner]], face)
        ink = acc[weld]
        ink /= np.maximum(np.linalg.norm(ink, axis=1, keepdims=True), 1e-12)
        return p, n, np.concatenate(self.tip), np.concatenate(self.shine), tris, ink


def tip_value(points, style):
    crown = CENTER + np.array([0, 0.11, 0])
    distance = np.linalg.norm(points - crown, axis=-1)
    return np.clip((distance - 0.11) / style.get('reach', 0.22), 0, 1)


def build_shell(mesh, env, style):
    locks = style['locks']
    count = len(locks)
    # Boundaries sit between neighbouring lock centres; each carries its notch height and blended motion.
    centers = np.radians([lock['at'] for lock in locks])
    bounds = []
    for k in range(count):
        a, b = locks[k], locks[(k + 1) % count]
        ca, cb = centers[k], centers[(k + 1) % count]
        if cb <= ca:
            cb += 2 * np.pi
        split = a.get('split', 0.5)
        bounds.append({'phi': ca + (cb - ca) * split, 'hem': a.get('notch_right', b.get('notch_left', None)),
                       'curl': (a.get('curl', 0) + b.get('curl', 0)) / 2,
                       'kick': min(a.get('kick', 0), b.get('kick', 0)) * 0.4,
                       'out': (a.get('out', 0) + b.get('out', 0)) / 2})
        if bounds[-1]['hem'] is None:
            bounds[-1]['hem'] = max(a['hem'], b['hem']) + 0.03
    band = style['shine']
    for k, lock in enumerate(locks):
        left, right = bounds[k - 1], bounds[k]
        lphi, rphi = left['phi'], right['phi']
        if lphi > centers[k]:
            lphi -= 2 * np.pi
        if rphi < centers[k]:
            rphi += 2 * np.pi
        tip_at = lock.get('tip', 0.0)  # where the tip sits across the lock, -1 (left edge) to 1 (right edge)
        tip_phi = centers[k] + (rphi - centers[k] if tip_at > 0 else centers[k] - lphi) * tip_at
        sharp = lock.get('shape', 1.0)
        columns = []
        for side, edge_phi, bound in ((-1, lphi, left), (1, rphi, right)):
            for u in ((1.0, 0.62, 0.28) if side < 0 else (0.28, 0.62, 1.0)):
                columns.append((side, u, tip_phi + (edge_phi - tip_phi) * u, bound))
            if side < 0:
                columns.append((0, 0.0, tip_phi, None))
        grid, tips, shines = [], [], []
        for side, u, phi, bound in columns:
            def blend(key, default=0.0):
                own = lock.get(key, default)
                return own if bound is None else own + (bound[key] - own) * u
            hem = lock['hem'] + ((bound['hem'] if bound else lock['hem']) - lock['hem']) * u ** sharp
            bulge = lock.get('bulge', style.get('bulge', 0.006)) * (1 - u)
            line, v = profile(env, phi, style, hem, blend('kick') if bound else lock.get('kick', 0),
                              blend('curl'), bulge, blend('out'))
            # Rows: crown, through the highlight band, down to the hem.
            theta = np.arccos(np.clip((line[:, 1] - CENTER[1]) / np.linalg.norm(line - CENTER, axis=1), -1, 1))
            # Each lock carries its own stroke of the band: widest on the ridge, closing to nothing at its edges.
            mid = TURNS(band['at'] + band.get('chevron', 0) * (1 - u) + band.get('slant', 0) * side * u
                        + band.get('tilt', 0) * np.cos(phi) + lock.get('shine_shift', 0))
            width = TURNS(band['width']) * (1 - band.get('pinch', 0.6) * u ** 2) * lock.get('shine_width', 1.0)
            if lock.get('dull'):
                width *= 0.0
            v_at = lambda t: float(np.interp(t, theta, v))  # noqa: E731
            hi = theta.max()
            rows_at = max(width, TURNS(3))
            marks = [v_at(min(mid - rows_at, hi * 0.9)), v_at(min(mid, hi * 0.93)), v_at(min(mid + rows_at, hi * 0.96))]
            fractions = [0.0, 0.07, marks[0] * 0.5]
            fractions += marks
            after = np.linspace(marks[2], 1.0, 7)[1:]
            fractions += list(after)
            fractions = np.maximum.accumulate(np.array(fractions))
            points = resample(line, v, fractions)
            rtheta = np.arccos(np.clip((points[:, 1] - CENTER[1]) / np.linalg.norm(points - CENTER, axis=1), -1, 1))
            shine = 1 - np.abs(rtheta - mid) / width if width > 1e-6 else np.zeros(len(points))
            shine = np.clip(shine, -1, 1)
            # Only the three band rows carry the tent; flatten others so it does not leak along long rows.
            shine[[i for i in range(len(points)) if i not in (3, 4, 5)]] = -1
            grid.append(points)
            tips.append(tip_value(points, style))
            shines.append(shine)
        grid = np.stack(grid, 1)  # rows x columns
        tips = np.stack(tips, 1)
        shines = np.stack(shines, 1)
        ridge = len(columns) // 2
        if style.get('ridge', True):
            mesh.patch(grid[:, :ridge + 1], tips[:, :ridge + 1], shines[:, :ridge + 1])
            mesh.patch(grid[:, ridge:], tips[:, ridge:], shines[:, ridge:])
        else:
            mesh.patch(grid, tips, shines)
        # Underside: the same lock pulled in by the hair's thickness, and a rim joining the two at the hem.
        thick = style.get('thickness', 0.009)
        inner = grid.copy()
        rows = grid.shape[0]
        for c in range(grid.shape[1]):
            line = grid[:, c]
            tangent = np.gradient(line, axis=0)
            inward = CENTER - line
            inward -= tangent * ((inward * tangent).sum(1) / np.maximum((tangent * tangent).sum(1), 1e-12))[:, None]
            inward /= np.maximum(np.linalg.norm(inward, axis=1, keepdims=True), 1e-9)
            inner[:, c] = line + inward * thick * np.linspace(1.6, 1.0, rows)[:, None]
        mesh.patch(inner, tips, np.full(tips.shape, -1.0), flip=True)
        rim = np.stack([grid[-1], inner[-1]], 0)
        mesh.patch(rim, np.stack([tips[-1], tips[-1]]), np.full((2, grid.shape[1]), -1.0))


# Blades --------------------------------------------------------------------

def catmull(points, samples):
    p = np.asarray(points, float)
    p = np.concatenate([[2 * p[0] - p[1]], p, [2 * p[-1] - p[-2]]])
    out = []
    for i in range(1, len(p) - 2):
        for t in np.linspace(0, 1, samples, endpoint=False):
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p[i]) + (-p[i - 1] + p[i + 1]) * t + (2 * p[i - 1] - 5 * p[i] + 4 * p[i + 1] - p[i + 2]) * t2
                              + (-p[i - 1] + 3 * p[i] - 3 * p[i + 1] + p[i + 2]) * t3))
    out.append(p[-2])
    return np.array(out)


def build_blade(mesh, style, blade):
    """A tapered solid along a curve with a diamond section: two flat faces each side of a ridge."""
    path = catmull(np.array(blade['path']) + CENTER * 0, blade.get('samples', 5))
    n = len(path)
    t = np.linspace(0, 1, n)
    widths = np.interp(t, *zip(*blade['width']))
    depths = np.interp(t, *zip(*blade['depth']))
    tangent = np.gradient(path, axis=0)
    tangent /= np.linalg.norm(tangent, axis=1, keepdims=True)
    face = np.array(blade.get('face', [0, 0, -1]), float)
    outs, sides = [], []
    for i in range(n):
        out = face - tangent[i] * face @ tangent[i]
        out /= np.linalg.norm(out)
        outs.append(out)
        sides.append(np.cross(tangent[i], out))
    outs, sides = np.array(outs), np.array(sides)
    twist = np.radians(np.interp(t, *zip(*blade.get('twist', [(0, 0), (1, 0)]))))
    o = outs * np.cos(twist)[:, None] + sides * np.sin(twist)[:, None]
    s = sides * np.cos(twist)[:, None] - outs * np.sin(twist)[:, None]
    ring = [path + s * widths[:, None], path + o * depths[:, None], path - s * widths[:, None],
            path - o * depths[:, None] * blade.get('back', 0.6)]
    tips = tip_value(path, style) if 'tip' not in blade else np.interp(t, *zip(*blade['tip']))
    band = blade.get('shine')
    for f in range(4):
        a, b = ring[f], ring[(f + 1) % 4]
        grid = np.stack([a, b], 1)
        shine = np.full((n, 2), -1.0)
        if band and f in (0, 1):
            centre, width = band
            shine[:] = (1 - np.abs(t - centre) / width)[:, None] * np.array([0.75, 1.0] if f == 0 else [1.0, 0.75])
        mesh.patch(grid, np.stack([tips, tips], 1), shine)
    # Cap the root.
    cap = np.stack([np.stack(ring)[:, 0], np.repeat(path[:1], 4, 0)], 0)
    mesh.patch(cap[:, list(range(4)) + [0]], np.zeros((2, 5)), np.full((2, 5), -1.0), flip=True)


def build_tie(mesh, at, axis, radius, length):
    axis = np.asarray(axis, float) / np.linalg.norm(axis)
    a = np.cross(axis, [0, 1, 0]) if abs(axis[1]) < 0.9 else np.cross(axis, [1, 0, 0])
    a /= np.linalg.norm(a)
    b = np.cross(axis, a)
    angles = np.linspace(0, 2 * np.pi, 7)
    ring = np.array([np.cos(x) * a + np.sin(x) * b for x in angles])
    at = np.asarray(at, float)
    grid = np.stack([at - axis * length / 2 + ring * radius, at + axis * length / 2 + ring * radius], 0)
    mesh.patch(grid, np.ones((2, 7)), np.full((2, 7), -1.0), flip=True)


# Styles --------------------------------------------------------------------

def lock(at, hem, **extra):
    return {'at': at, 'hem': hem, **extra}


STYLES = {
    # Short angular bob: a blunt, lightly notched fringe; the sides flare out into big points at the jaw.
    'bob': {
        'volume': {'base': 0.010, 'crown': 0.014, 'back': 0.012, 'sides': 0.002, 'brow': 0.02},
        'leave': 96, 'bulge': 0.011, 'thickness': 0.008, 'reach': 0.2, 'tuck': 0.022,
        'shine': {'at': 40, 'width': 7, 'chevron': 0, 'slant': 4, 'pinch': 0.75},
        'locks': [
            lock(0, 0.090, shape=6, notch_right=0.112),
            lock(19, 0.087, shape=5, tip=0.2, notch_right=0.100),
            lock(37, 0.091, shape=4, tip=0.45, curl=0.004, notch_right=0.115, shine_shift=4),
            lock(62, -0.036, shape=3, tip=0.3, kick=0.012, curl=0.006, notch_right=-0.012, shine_shift=-3),
            lock(92, -0.026, shape=2.2, tip=0.15, kick=0.018, notch_right=0.0),
            lock(122, -0.012, shape=2.2, kick=0.022, shine_shift=3),
            lock(154, -0.006, shape=2.5, tip=0.1, kick=0.012),
            lock(180, -0.012, shape=2.5, kick=0.01, shine_shift=-2),
            lock(-154, -0.006, shape=2.5, tip=-0.1, kick=0.012),
            lock(-122, -0.012, shape=2.2, kick=0.022, shine_shift=3),
            lock(-92, -0.026, shape=2.2, tip=-0.15, kick=0.018, notch_right=-0.012),
            lock(-62, -0.036, shape=3, tip=-0.3, kick=0.012, curl=-0.006, notch_right=0.115, shine_shift=-3),
            lock(-37, 0.091, shape=4, tip=-0.45, curl=-0.004, notch_right=0.100, shine_shift=4),
            lock(-19, 0.087, shape=5, tip=-0.2, notch_right=0.112),
        ],
    },
    # Expressive swept cut: a fringe parted high on the left and thrown across the brow in long hooked
    # locks, a high crown, and short layered sides and nape that flick out into points.
    'swept': {
        'volume': {'base': 0.010, 'crown': 0.024, 'back': 0.018, 'sides': 0.0, 'brow': 0.022},
        'leave': [(0, 94), (90, 96), (180, 106)], 'bulge': 0.012, 'thickness': 0.008, 'reach': 0.17, 'tuck': 0.010,
        'shine': {'at': 38, 'width': 7, 'slant': 4, 'pinch': 0.75},
        'locks': [
            lock(-14, 0.074, shape=1.2, tip=-0.8, curl=-0.050, kick=0.008, notch_right=0.112),
            lock(12, 0.084, shape=1.2, tip=-0.8, curl=-0.052, kick=0.006, notch_right=0.122, shine_shift=3),
            lock(34, 0.100, shape=1.2, tip=-0.7, curl=-0.040, kick=0.006, notch_right=0.150),
            lock(56, 0.052, shape=1.3, tip=0.6, curl=0.030, kick=0.018, notch_right=0.084, shine_shift=-3),
            lock(86, 0.036, shape=1.3, tip=0.6, curl=0.034, kick=0.026, notch_right=0.070),
            lock(118, 0.010, shape=1.3, tip=0.5, curl=0.026, kick=0.032, notch_right=0.052, shine_shift=3),
            lock(150, -0.018, shape=1.4, tip=0.4, curl=0.012, kick=0.030, notch_right=0.040),
            lock(-176, -0.030, shape=1.4, tip=-0.1, curl=0.0, kick=0.028, notch_right=0.044, shine_shift=-2),
            lock(-144, -0.010, shape=1.3, tip=-0.4, curl=-0.014, kick=0.032, notch_right=0.056),
            lock(-112, 0.020, shape=1.3, tip=-0.5, curl=-0.026, kick=0.028, notch_right=0.068, shine_shift=2),
            lock(-80, 0.030, shape=1.4, tip=-0.5, curl=-0.030, kick=0.018, notch_right=0.062),
            lock(-46, 0.046, shape=1.2, tip=-0.7, curl=-0.040, kick=0.012, notch_right=0.104, shine_shift=-3),
        ],
    },
    # High ponytail: a sleek shell with a centre-parted fringe and long locks framing the face; the
    # tail leaves the crown through a tie and falls down the back in three tapering blades.
    'ponytail': {
        'volume': {'base': 0.007, 'crown': 0.010, 'back': 0.002, 'sides': 0.0, 'brow': 0.018},
        'leave': [(0, 94), (55, 96), (85, 112), (180, 120)], 'bulge': 0.007, 'ears_covered': False, 'thickness': 0.008, 'reach': 0.22, 'tuck': 0.02,
        'shine': {'at': 42, 'width': 7, 'slant': 3, 'pinch': 0.75},
        'locks': [
            lock(-9, 0.086, shape=1.6, tip=-0.2, curl=-0.006, notch_right=0.124),
            lock(9, 0.086, shape=1.6, tip=0.2, curl=0.006, notch_right=0.094),
            lock(27, 0.078, shape=1.8, tip=0.3, curl=0.008, notch_right=0.112, shine_shift=3),
            lock(47, -0.075, shape=2.6, tip=0.1, kick=0.004, curl=-0.004, notch_right=0.084, shine_shift=-3),
            lock(66, 0.088, shape=1.4, tip=0.5, curl=0.012, notch_right=0.096),
            lock(92, 0.078, shape=1.4, tip=0.5, curl=0.022, notch_right=0.060),
            lock(122, 0.040, shape=1.5, tip=0.4, curl=0.018, notch_right=0.036),
            lock(156, 0.020, shape=1.6, tip=0.2, curl=0.008),
            lock(-156, 0.020, shape=1.6, tip=-0.2, curl=-0.008, notch_right=0.036),
            lock(-122, 0.040, shape=1.5, tip=-0.4, curl=-0.018, notch_right=0.060),
            lock(-92, 0.078, shape=1.4, tip=-0.5, curl=-0.022, notch_right=0.096),
            lock(-66, 0.088, shape=1.4, tip=-0.5, curl=-0.012, notch_right=0.084),
            lock(-47, -0.075, shape=2.6, tip=-0.1, kick=0.004, curl=0.004, notch_right=0.112, shine_shift=-3),
            lock(-27, 0.078, shape=1.8, tip=-0.3, curl=-0.008, notch_right=0.094, shine_shift=3),
        ],
        'extras': lambda env: ponytail(env),
    },
}


def ponytail(env):
    theta, phi = TURNS(48), TURNS(180)
    tie = CENTER + direction(np.array(theta), np.array(phi)) * (env(np.array(theta), np.array(phi)) + 0.010)
    tie = np.asarray(tie, float)
    blades = []
    # A broad centre lock with two narrower ones riding its sides; they part toward the ends.
    for side, length, spread, width in ((0, 1.0, 0.0, 0.027), (1, 0.84, 0.036, 0.017), (-1, 0.78, -0.038, 0.017)):
        path = [tie + [side * 0.004, -0.022, 0.040],
                tie + [side * 0.010, 0.016, -0.030],
                tie + [spread * 0.5, -0.016, -0.098],
                tie + [spread, -0.150 * length, -0.118],
                tie + [spread * 1.5, -0.320 * length, -0.085]]
        blades.append({'path': path, 'face': [side * 0.35, 0.3, -1], 'samples': 4,
                       'width': [(0, 0.012), (0.2, 0.016), (0.36, width), (0.55, width * 1.08), (0.85, width * 0.55), (1, 0.0)],
                       'depth': [(0, 0.012), (0.2, 0.017), (0.36, 0.022), (0.75, 0.013), (1, 0.0)], 'back': 0.9,
                       'twist': [(0, 0), (1, side * 22)], 'shine': (0.28, 0.08)})
    # The tie wraps the tail where it leaves the head.
    ring = catmull(blades[0]['path'], 4)
    at = ring[5]
    axis = ring[6] - ring[4]
    ties = [{'at': at, 'axis': axis, 'radius': 0.024, 'length': 0.016}]
    return blades, ties


def build_style(env, style):
    mesh = Mesh()
    build_shell(mesh, env, style)
    extras = style.get('extras')
    blades, tie_list = extras(env) if extras else ([], [])
    for blade in blades:
        build_blade(mesh, style, blade)
    ties = Mesh()
    for tie in tie_list:
        build_tie(ties, **tie)
    return mesh, ties


def main():
    width_a = face_width(os.path.join(out_dir, 'pilot.glb'))
    width_b = face_width(os.path.join(out_dir, 'pilot-b.glb'))
    points = np.concatenate([head_points(os.path.join(out_dir, 'pilot.glb'), 1.0),
                             head_points(os.path.join(out_dir, 'pilot-b.glb'), width_a / width_b)])
    # Styles that leave the ears out fit a skull without them.
    ear = (np.abs(points[:, 0]) > 0.093) & (points[:, 1] > 0.02) & (points[:, 1] < 0.09) & (np.abs(points[:, 2] - 0.002) < 0.045)
    envelopes = {True: Envelope(points), False: Envelope(points[~ear])}
    only = sys.argv[2:]
    writer = Writer()
    J = writer.json
    J['materials'].append({'name': 'Hair', 'pbrMetallicRoughness': {'baseColorFactor': [1, 1, 1, 1],
                                                                    'metallicFactor': 0, 'roughnessFactor': 1}})
    J['materials'].append({'name': 'Tie', 'pbrMetallicRoughness': {'baseColorFactor': [1, 1, 1, 1],
                                                                   'metallicFactor': 0, 'roughnessFactor': 1}})
    roots = []
    for name, style in STYLES.items():
        if only and name not in only:
            continue
        hair, ties = build_style(envelopes[style.get('ears_covered', True)], style)
        primitives = []
        for material, part in ((0, hair), (1, ties)):
            if not part.count:
                continue
            p, n, tip, shine, tris, ink = part.arrays()
            primitives.append({'attributes': {
                'POSITION': writer.accessor(p.astype(np.float32), 34962, minmax=True),
                'NORMAL': writer.accessor(n.astype(np.float32), 34962),
                '_TIP': writer.accessor(tip.astype(np.float32), 34962),
                '_SHINE': writer.accessor(shine.astype(np.float32), 34962),
                '_INK': writer.accessor(ink.astype(np.float32), 34962)},
                'indices': writer.accessor(tris.astype(np.uint16 if len(p) < 65536 else np.uint32).ravel(), 34963),
                'material': material})
        J['meshes'].append({'name': f'hair_{name}', 'primitives': primitives})
        J['nodes'].append({'name': f'hair_{name}', 'mesh': len(J['meshes']) - 1})
        roots.append(len(J['nodes']) - 1)
        print('hair', name, sum(J['accessors'][pr['attributes']['POSITION']]['count'] for pr in primitives), 'vertices')
    J['nodes'].append({'name': 'hair', 'children': roots, 'extras': {'faceWidth': float(width_a)}})
    J['scenes'] = [{'nodes': [len(J['nodes']) - 1]}]
    J['scene'] = 0
    path = os.path.join(out_dir, 'hair.glb')
    writer.save(path)
    print('wrote', path, f'{os.path.getsize(path) / 1e3:.0f} kB')


main()
