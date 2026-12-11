"""Builds public/models/rigs.glb: the five rigs worn on a pilot's back.

Run headless:  ~/.local/bin/blender -b -P scripts/rigs/build-rigs.py -- public/models/rigs.glb

Everything is modelled from primitives here (no imported meshes), so the file is
fully original. Style: chunky, bevelled, toy-like, saturated colours.

Authoring frame (Blender, Z up), in metres:
- origin is the pilot's back surface at the upper spine (spine_03 height),
- +Y points away from the back (behind the pilot), -Y into the body,
- +X is the pilot's left, -X the pilot's right,
- +Z is up.
The glTF export turns this into +Y up and -Z behind, which is the outfit spine
frame the client mounts rigs in.

Moving parts are empties with identity rest rotation; the client drives them:
- kite_rib_{l,r}{0..4}: fan ribs, rotate about their local glTF Z axis.
- anchor_wing_{l,r} (spread, glTF Z) > anchor_flap_{l,r} (stroke, glTF X); anchor_tail.
- tether_drum (spins about glTF X), tether_hook (hidden while the line is out), tether_muzzle (line start).
- comet_body (shakes), comet_glow (charge glow, scaled), comet_flame_mount (exhaust origin, pointing glTF -Y).
- keel_fin (leans into turns about glTF Z), keel_wheel_{l,r} (roll about glTF X).
"""
import math
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

OUT = sys.argv[sys.argv.index('--') + 1]

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# ---------------------------------------------------------------- palette

NAVY = 0x2a2b5c
INK = 0x231d3d
CREAM = 0xfff3dc
WHITE = 0xffffff
YELLOW = 0xffd23f
GOLD = 0xf6b42c
STEEL = 0x6f78a8
STEEL_DARK = 0x464d7a

KITE_MINT = 0x7fe3c4
KITE_TEAL = 0x23b39b
KITE_CORAL = 0xff7a6b
KITE_SKY = 0x8fd3ff

ANCHOR_ORANGE = 0xf5a04e
ANCHOR_RUFOUS = 0xe0682f
ANCHOR_EMERALD = 0x2fd08f
ANCHOR_SEA = 0x1fa7a0
ANCHOR_MAGENTA = 0xff4fa3

TETHER_PURPLE = 0xc78cff
TETHER_GRAPE = 0x7b4fd6
TETHER_ROPE = 0xf3cf8f
TETHER_ROPE_DARK = 0xd9a85e
TETHER_LIME = 0xb6f25a
TETHER_RED = 0xff5a5a

COMET_CORAL = 0xff6f61
COMET_RED = 0xe8423a
COMET_SHELL = 0xfff1dc
COMET_GLASS = 0x2f4aa0
COMET_FIRE = 0xffb347

KEEL_SKY = 0x5fd0ff
KEEL_DEEP = 0x2a6fc2
KEEL_ORANGE = 0xff9a3d
KEEL_RUBBER = 0x2b2f45


def linear(hex_color):
    channels = [((hex_color >> 16) & 255) / 255, ((hex_color >> 8) & 255) / 255, (hex_color & 255) / 255]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels) + (1.0,)


_materials = {}


def mat(hex_color, emit=0.0):
    key = (hex_color, emit)
    if key in _materials:
        return _materials[key]
    material = bpy.data.materials.new(f'rig_{hex_color:06x}' + ('_glow' if emit else ''))
    material.use_nodes = True
    bsdf = material.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = linear(hex_color)
    bsdf.inputs['Roughness'].default_value = 0.55
    bsdf.inputs['Metallic'].default_value = 0.0
    if emit:
        bsdf.inputs['Emission Color'].default_value = linear(hex_color)
        bsdf.inputs['Emission Strength'].default_value = emit
    _materials[key] = material
    return material


# ---------------------------------------------------------------- objects

def link(obj, parent, loc, rot, scale):
    scene.collection.objects.link(obj)
    obj.parent = parent
    obj.location = loc
    obj.rotation_mode = 'XYZ'
    obj.rotation_euler = rot
    obj.scale = scale
    return obj


def empty(name, parent=None, loc=(0, 0, 0), rot=(0, 0, 0)):
    return link(bpy.data.objects.new(name, None), parent, loc, rot, (1, 1, 1))


_count = [0]


def solid(bm, color, parent, loc=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1), name=None, emit=0.0, smooth=True):
    _count[0] += 1
    name = name or f'{parent.name if parent else "part"}_{_count[0]}'
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for polygon in mesh.polygons:
        polygon.use_smooth = smooth
    mesh.materials.append(mat(color, emit))
    return link(bpy.data.objects.new(name, mesh), parent, loc, rot, scale)


# ---------------------------------------------------------------- shapes (each returns a bmesh)

def box(sx, sy, sz, bevel=0.0, segments=3):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=bm.verts[:])
    if bevel:
        bmesh.ops.bevel(bm, geom=bm.edges[:] + bm.verts[:], offset=bevel, segments=segments, profile=0.5, affect='EDGES',
                        clamp_overlap=True)
    return bm


def cylinder(r1, r2, depth, segments=24, bevel=0.0, axis='Z'):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segments, radius1=r1, radius2=r2, depth=depth)
    if bevel:
        rims = [e for e in bm.edges if len(e.link_faces) == 2 and abs(e.link_faces[0].normal.dot(e.link_faces[1].normal)) < 0.5]
        bmesh.ops.bevel(bm, geom=rims, offset=bevel, segments=3, profile=0.5, affect='EDGES', clamp_overlap=True)
    orient(bm, axis)
    return bm


def sphere(radius, u=24, v=14):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u, v_segments=v, radius=radius)
    return bm


def torus(major, minor, major_segments=32, minor_segments=10, axis='Z', arc=math.tau):
    bm = bmesh.new()
    closed = arc >= math.tau - 1e-6
    count = major_segments if closed else major_segments + 1
    rings = []
    for i in range(count):
        a = arc * i / major_segments
        ring = []
        for j in range(minor_segments):
            b = math.tau * j / minor_segments
            r = major + minor * math.cos(b)
            ring.append(bm.verts.new((r * math.cos(a), r * math.sin(a), minor * math.sin(b))))
        rings.append(ring)
    for i in range(count if closed else count - 1):
        a, b = rings[i], rings[(i + 1) % count]
        for j in range(minor_segments):
            k = (j + 1) % minor_segments
            bm.faces.new((a[j], b[j], b[k], a[k]))
    if not closed:
        for ring in (rings[0], rings[-1]):
            bm.faces.new(ring)
    orient(bm, axis)
    return bm


def lathe(profile, segments=28, axis='Z', cap_bottom=False, cap_top=False):
    """Revolves (radius, height) points about Z."""
    bm = bmesh.new()
    rings = []
    for radius, height in profile:
        if radius < 1e-5:
            rings.append([bm.verts.new((0, 0, height))])
            continue
        rings.append([bm.verts.new((radius * math.cos(math.tau * i / segments), radius * math.sin(math.tau * i / segments), height))
                      for i in range(segments)])
    for a, b in zip(rings, rings[1:]):
        for i in range(segments):
            j = (i + 1) % segments
            if len(a) == 1:
                bm.faces.new((a[0], b[i], b[j]))
            elif len(b) == 1:
                bm.faces.new((a[i], b[0], a[j]))
            else:
                bm.faces.new((a[i], b[i], b[j], a[j]))
    if cap_bottom and len(rings[0]) > 1:
        bm.faces.new(list(reversed(rings[0])))
    if cap_top and len(rings[-1]) > 1:
        bm.faces.new(rings[-1])
    orient(bm, axis)
    return bm


def slab(points, thickness, bevel=0.0, plane='XZ'):
    """A flat shape extruded to a thickness. Points are 2D in the given plane; thickness runs along the third axis."""
    bm = bmesh.new()
    if plane == 'XZ':
        verts = [bm.verts.new((x, -thickness / 2, z)) for x, z in points]
        offset = (0, thickness, 0)
    else:  # 'XY'
        verts = [bm.verts.new((x, y, -thickness / 2)) for x, y in points]
        offset = (0, 0, thickness)
    face = bm.faces.new(verts)
    extruded = bmesh.ops.extrude_face_region(bm, geom=[face])
    moved = [g for g in extruded['geom'] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, vec=offset, verts=moved)
    if bevel:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=2, profile=0.5, affect='EDGES', clamp_overlap=True)
    # Long n-gons shade badly; triangulate the caps.
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    return bm


def tube(points, radii, sides=10):
    """A tube swept along 3D points with per-point radius, capped."""
    bm = bmesh.new()
    pts = [Vector(p) for p in points]
    side = Vector((1, 0, 0))
    rings = []
    for i, p in enumerate(pts):
        forward = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        if abs(forward.dot(side)) > 0.95:
            side = Vector((0, 1, 0))
        upward = forward.cross(side).normalized()
        side = upward.cross(forward).normalized()
        rings.append([bm.verts.new(p + (side * math.cos(math.tau * k / sides) + upward * math.sin(math.tau * k / sides)) * radii[i])
                      for k in range(sides)])
    for a, b in zip(rings, rings[1:]):
        for k in range(sides):
            n = (k + 1) % sides
            bm.faces.new((a[k], b[k], b[n], a[n]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    return bm


def orient(bm, axis):
    if axis == 'X':
        bmesh.ops.rotate(bm, verts=bm.verts[:], cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, 'Y'))
    elif axis == 'Y':
        bmesh.ops.rotate(bm, verts=bm.verts[:], cent=(0, 0, 0), matrix=Matrix.Rotation(-math.pi / 2, 3, 'X'))


def mirror_x(bm):
    bmesh.ops.scale(bm, vec=(-1, 1, 1), verts=bm.verts[:])
    bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    return bm


def bolt(parent, loc, radius=0.014, color=YELLOW, axis='Y'):
    """A domed rivet facing +axis."""
    bm = lathe([(radius, 0), (radius, radius * 0.25), (radius * 0.8, radius * 0.75), (radius * 0.4, radius * 1.0), (0, radius * 1.05)],
               segments=12, cap_bottom=True)
    if axis == 'Y':
        bmesh.ops.rotate(bm, verts=bm.verts[:], cent=(0, 0, 0), matrix=Matrix.Rotation(-math.pi / 2, 3, 'X'))
        bmesh.ops.scale(bm, vec=(1, -1, 1), verts=bm.verts[:])
        bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
    elif axis == '-X':
        bmesh.ops.rotate(bm, verts=bm.verts[:], cent=(0, 0, 0), matrix=Matrix.Rotation(-math.pi / 2, 3, 'Y'))
    elif axis == 'X':
        bmesh.ops.rotate(bm, verts=bm.verts[:], cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, 'Y'))
    return solid(bm, color, parent, loc)


def backplate(parent, body, trim, width=0.24, height=0.3):
    """The plate the harness straps clip into. Its front face sits on the back surface."""
    solid(box(width, 0.045, height, bevel=0.018), body, parent, (0, 0.024, 0))
    solid(box(width + 0.02, 0.02, height + 0.02, bevel=0.009), trim, parent, (0, 0.006, 0))
    for sx in (-1, 1):
        for sz in (-1, 1):
            bolt(parent, (sx * (width / 2 - 0.028), 0.047, sz * (height / 2 - 0.028)), 0.013)
        # Strap tabs at the top corners, where the shoulder straps enter.
        solid(box(0.05, 0.03, 0.04, bevel=0.01), NAVY, parent, (sx * 0.08, 0.02, height / 2 + 0.008))
        solid(cylinder(0.012, 0.012, 0.056, 12, axis='X'), YELLOW, parent, (sx * 0.08, 0.026, height / 2 + 0.03))


# ---------------------------------------------------------------- Kite: two folding fans

KITE_RIBS = 5
KITE_SPAN = math.radians(26)
KITE_LENGTH = 0.66


def fan_panel(spread, inner, outer, scallop):
    """A pleat of the fan: a wedge from the rib (+Z) toward +X, with a scalloped outer edge."""
    steps = 10
    outline = []
    for i in range(steps + 1):
        a = spread * i / steps
        r = outer + scallop * math.sin(math.pi * i / steps)
        outline.append((r * math.sin(a), r * math.cos(a)))
    for i in range(steps, -1, -1):
        a = spread * i / steps
        outline.append((inner * math.sin(a), inner * math.cos(a)))
    return outline


def band(spread, r0, r1, scallop0, scallop1, steps=10):
    outline = []
    for i in range(steps + 1):
        a = spread * i / steps
        r = r1 + scallop1 * math.sin(math.pi * i / steps)
        outline.append((r * math.sin(a), r * math.cos(a)))
    for i in range(steps, -1, -1):
        a = spread * i / steps
        r = r0 + scallop0 * math.sin(math.pi * i / steps)
        outline.append((r * math.sin(a), r * math.cos(a)))
    return outline


def build_kite():
    root = empty('kite')
    backplate(root, KITE_TEAL, NAVY)
    # The spine: a tall bar with a kite-diamond emblem.
    solid(box(0.07, 0.05, 0.46, bevel=0.022), KITE_MINT, root, (0, 0.07, 0.03))
    solid(box(0.03, 0.054, 0.44, bevel=0.01), CREAM, root, (0, 0.074, 0.03))
    diamond = [(0, 0.13), (0.085, 0.0), (0, -0.11), (-0.085, 0.0)]
    solid(slab(diamond, 0.03, bevel=0.008), KITE_CORAL, root, (0, 0.1, -0.04))
    solid(slab([(0, 0.1), (0.06, 0.0), (0, -0.08), (-0.06, 0.0)], 0.034, bevel=0.005), CREAM, root, (0, 0.104, -0.04), scale=(0.55, 1, 0.55))
    solid(box(0.012, 0.04, 0.2, bevel=0.004), KITE_CORAL, root, (0, 0.118, -0.04))
    solid(box(0.15, 0.04, 0.012, bevel=0.004), KITE_CORAL, root, (0, 0.118, -0.03))
    # Finial at the top.
    solid(sphere(0.034), YELLOW, root, (0, 0.07, 0.28))
    solid(cylinder(0.0, 0.03, 0.06, 4), KITE_CORAL, root, (0, 0.07, 0.33))
    # A tail spool at the bottom (the client hangs ribbons from kite_tail).
    solid(cylinder(0.03, 0.03, 0.08, 16, bevel=0.006, axis='X'), YELLOW, root, (0, 0.08, -0.22))
    empty('kite_tail', root, (0, 0.09, -0.25))

    for side, tag in ((1, 'l'), (-1, 'r')):
        hub = (side * 0.075, 0.115, 0.13)
        # Hub cap and swivel.
        solid(cylinder(0.05, 0.05, 0.03, 24, bevel=0.008, axis='Y'), NAVY, root, (hub[0], 0.09, hub[2]))
        dome = sphere(0.045)
        bmesh.ops.scale(dome, vec=(1, 0.55, 1), verts=dome.verts[:])
        solid(dome, YELLOW, root, (hub[0], 0.15, hub[2]))
        bolt(root, (hub[0], 0.17, hub[2]), 0.012, KITE_CORAL)
        for i in range(KITE_RIBS):
            pivot = empty(f'kite_rib_{tag}{i}', root, (hub[0], hub[1] + 0.004 * (KITE_RIBS - i), hub[2]))
            # The rib: a tapered rod with a ball tip, along +Z.
            rod = tube([(0, 0, 0.03), (0, 0, KITE_LENGTH * 0.5), (0, 0, KITE_LENGTH + 0.02)], [0.011, 0.009, 0.007], 8)
            solid(rod, CREAM, pivot)
            solid(sphere(0.022, 12, 8), KITE_CORAL if i % 2 == 0 else YELLOW, pivot, (0, 0, KITE_LENGTH + 0.035))
            solid(torus(0.016, 0.006, 12, 6, axis='Z'), YELLOW, pivot, (0, 0, 0.09))
            if i == KITE_RIBS - 1:
                continue
            panel = fan_panel(KITE_SPAN, 0.07, KITE_LENGTH - 0.04, 0.045)
            body = KITE_MINT if i % 2 == 0 else CREAM
            bm = slab(panel, 0.008, bevel=0.002)
            if side < 0:
                mirror_x(bm)
            solid(bm, body, pivot, (0, -0.003, 0))
            edge = slab(band(KITE_SPAN, KITE_LENGTH - 0.11, KITE_LENGTH - 0.04, 0.045, 0.045), 0.011)
            if side < 0:
                mirror_x(edge)
            solid(edge, KITE_CORAL if i % 2 == 0 else KITE_TEAL, pivot, (0, -0.003, 0))
            # A star on cream pleats, a dot on mint ones.
            mid = KITE_SPAN * 0.5
            at = (side * 0.36 * math.sin(mid), -0.003, 0.36 * math.cos(mid))
            if body == CREAM:
                star = [(math.cos(math.pi / 2 + k * math.pi / 5) * (0.045 if k % 2 == 0 else 0.019),
                         math.sin(math.pi / 2 + k * math.pi / 5) * (0.045 if k % 2 == 0 else 0.019)) for k in range(10)]
                solid(slab(star, 0.012, bevel=0.002), YELLOW, pivot, at, (0, side * -mid, 0))
            else:
                solid(cylinder(0.028, 0.028, 0.012, 18, axis='Y'), KITE_SKY, pivot, at)
    return root


# ---------------------------------------------------------------- Anchor: a clockwork hummingbird

def feather(length, width, tip_round=0.5):
    """A leaf-shaped feather pointing -Z (down), in the XZ plane."""
    pts = []
    steps = 12
    for i in range(steps + 1):
        t = i / steps
        pts.append((width * math.sin(math.pi * t) ** tip_round * (1 - 0.35 * t), -length * t))
    for i in range(steps - 1, 0, -1):
        t = i / steps
        pts.append((-width * 0.55 * math.sin(math.pi * t) ** tip_round * (1 - 0.35 * t), -length * t))
    return pts


def build_anchor():
    root = empty('anchor')
    backplate(root, ANCHOR_RUFOUS, NAVY, height=0.26)
    # Saddle that holds the bird.
    solid(box(0.16, 0.05, 0.12, bevel=0.02), NAVY, root, (0, 0.06, -0.06))
    solid(torus(0.07, 0.012, 24, 8, axis='Y'), YELLOW, root, (0, 0.085, -0.06))

    # The bird leans so its head peeks over the pilot's left shoulder and its tail sweeps out to the right.
    bird = empty('anchor_bird', root, (-0.02, 0.17, 0.0), (0, math.radians(20), 0))
    bird.scale = (1.25, 1.25, 1.25)
    # Plump body: rufous back facing the camera, cream breast toward the pilot.
    body = sphere(0.1, 28, 16)
    bmesh.ops.scale(body, vec=(1.15, 1.0, 1.75), verts=body.verts[:])
    solid(body, ANCHOR_ORANGE, bird)
    breast = sphere(0.09, 24, 14)
    bmesh.ops.scale(breast, vec=(1.0, 0.7, 1.5), verts=breast.verts[:])
    solid(breast, CREAM, bird, (0, -0.04, -0.01))
    # Clockwork key on its back: a little windup key, for the toy feel.
    solid(cylinder(0.01, 0.01, 0.05, 10, axis='Y'), GOLD, bird, (0, 0.13, -0.04))
    key = slab([(-0.045, 0.0), (-0.035, 0.03), (-0.01, 0.025), (0.0, 0.008), (0.01, 0.025), (0.035, 0.03), (0.045, 0.0),
                (0.035, -0.03), (0.01, -0.025), (0.0, -0.008), (-0.01, -0.025), (-0.035, -0.03)], 0.014, bevel=0.004)
    solid(key, YELLOW, bird, (0, 0.16, -0.04))
    # Magenta gorget collar and the head.
    solid(torus(0.07, 0.022, 28, 10, axis='Z'), ANCHOR_MAGENTA, bird, (0, 0.0, 0.15))
    head = empty('anchor_head', bird, (0, 0.0, 0.22))
    solid(sphere(0.085, 26, 16), ANCHOR_ORANGE, head)
    cap = sphere(0.088, 26, 16)
    bmesh.ops.delete(cap, geom=[v for v in cap.verts if v.co.z < 0.01], context='VERTS')
    solid(cap, ANCHOR_EMERALD, head, (0, 0.004, 0.006))
    for sx in (-1, 1):
        # Big glossy eyes on the sides, angled back toward the camera.
        eye = sphere(0.034, 18, 12)
        bmesh.ops.scale(eye, vec=(0.6, 1, 1.15), verts=eye.verts[:])
        solid(eye, INK, head, (sx * 0.066, 0.03, 0.008), (0, 0, sx * 0.5))
        solid(sphere(0.011, 10, 8), WHITE, head, (sx * 0.074, 0.05, 0.026), emit=0.6)
        solid(sphere(0.006, 8, 6), WHITE, head, (sx * 0.08, 0.035, -0.006), emit=0.6)
        # Rosy cheek.
        cheek = sphere(0.016, 12, 8)
        bmesh.ops.scale(cheek, vec=(0.4, 1, 0.7), verts=cheek.verts[:])
        solid(cheek, ANCHOR_MAGENTA, head, (sx * 0.075, -0.01, -0.03))
    # A long needle beak, tilted back so it pokes up behind the pilot's head.
    beak = lathe([(0.016, 0.0), (0.012, 0.06), (0.006, 0.16), (0.0, 0.2)], 12, cap_bottom=True)
    solid(beak, INK, head, (0, 0.03, 0.07), (math.radians(-28), 0, 0))
    solid(torus(0.016, 0.005, 12, 6), YELLOW, head, (0, 0.03, 0.075), (math.radians(-28), 0, 0))

    # Wings: spread pivot (glTF Z) > flap pivot (glTF X). At rest they fold down along the body.
    for side, tag in ((1, 'l'), (-1, 'r')):
        spread = empty(f'anchor_wing_{tag}', bird, (side * 0.09, 0.05, 0.1))
        flap = empty(f'anchor_flap_{tag}', spread)
        solid(sphere(0.03, 14, 10), ANCHOR_RUFOUS, flap)
        layers = [(0.42, 0.075, ANCHOR_SEA, 0.0), (0.36, 0.07, ANCHOR_EMERALD, 0.006), (0.2, 0.06, ANCHOR_ORANGE, 0.012)]
        for length, width, color, lift in layers:
            bm = slab(feather(length, width, 0.7), 0.012, bevel=0.003)
            if side < 0:
                mirror_x(bm)
            solid(bm, color, flap, (0, lift + 0.01, -0.02))
        # Cream tip stripe on the long feather.
        tip = slab([(0.0, -0.33), (side * 0.04, -0.36), (side * 0.025, -0.41), (0.0, -0.42), (-side * 0.02, -0.38)], 0.014)
        if side < 0:
            bmesh.ops.reverse_faces(tip, faces=tip.faces[:])
        solid(tip, CREAM, flap, (0, 0.01, -0.02))

    # Tail fan: five feathers, emerald with white tips.
    tail = empty('anchor_tail', bird, (0, 0.04, -0.15))
    for k in range(5):
        angle = math.radians((k - 2) * 11)
        holder = empty(f'anchor_tail_{k}', tail, (0, 0.004 * abs(k - 2), 0), (0, angle, 0))
        solid(slab(feather(0.22, 0.04, 0.4), 0.01, bevel=0.002), ANCHOR_MAGENTA if k == 2 else ANCHOR_EMERALD if k % 2 == 0 else ANCHOR_SEA, holder)
        solid(slab([(0, -0.18), (0.03, -0.195), (0.022, -0.215), (0, -0.222), (-0.022, -0.205)], 0.013), WHITE, holder, (0, 0.002, 0))
    return root


# ---------------------------------------------------------------- Tether: winch drum and grapnel launcher

def grapnel(parent):
    """A three-tined grapnel pointing -Y (forward)."""
    solid(cylinder(0.015, 0.015, 0.16, 12, axis='Y'), GOLD, parent, (0, 0.02, 0))
    solid(torus(0.024, 0.008, 16, 8, axis='Y'), YELLOW, parent, (0, 0.105, 0))
    solid(sphere(0.026, 14, 10), YELLOW, parent, (0, -0.06, 0))
    solid(cylinder(0.0, 0.02, 0.05, 12, axis='Y'), GOLD, parent, (0, -0.095, 0), (math.pi, 0, 0))
    for k in range(3):
        a = math.tau * k / 3 + math.pi / 2
        direction = Vector((math.cos(a), 0, math.sin(a)))
        pts = []
        for i in range(9):
            t = i / 8
            out = 0.075 * math.sin(t * math.pi * 0.62)
            back = -0.06 + 0.11 * t - 0.03 * t * t
            pts.append((direction * out + Vector((0, back, 0)))[:])
        solid(tube(pts, [0.011 - 0.006 * (i / 8) for i in range(9)], 8), GOLD, parent)
        solid(cylinder(0.0, 0.013, 0.03, 8), YELLOW, parent, (direction * 0.07 + Vector((0, 0.06, 0)))[:],
              (math.radians(-60), 0, 0))


def build_tether():
    root = empty('tether')
    backplate(root, TETHER_GRAPE, NAVY)
    # Yoke: side cheeks holding the drum.
    for sx in (-1, 1):
        cheek = slab([(-0.1, -0.11), (0.1, -0.11), (0.12, 0.04), (0.06, 0.13), (-0.06, 0.13), (-0.12, 0.04)], 0.028, bevel=0.008, plane='XY')
        bmesh.ops.rotate(cheek, verts=cheek.verts[:], cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, 'Y'))
        # Now the cheek lies in the YZ plane: local X -> -Z, local Y -> Y.
        solid(cheek, TETHER_PURPLE, root, (sx * 0.148, 0.1, 0.0), (0, 0, 0), (1, 0.9, 1))
        bolt(root, (sx * 0.164, 0.12, 0.0), 0.022, YELLOW, 'X' if sx > 0 else '-X')
    drum = empty('tether_drum', root, (0, 0.12, 0.0))
    solid(cylinder(0.07, 0.07, 0.25, 28, axis='X'), TETHER_PURPLE, drum)
    for sx in (-1, 1):
        flange = cylinder(0.115, 0.115, 0.022, 32, bevel=0.007, axis='X')
        solid(flange, YELLOW, drum, (sx * 0.12, 0, 0))
        for k in range(6):
            a = math.tau * k / 6
            solid(cylinder(0.013, 0.013, 0.026, 10, axis='X'), TETHER_GRAPE, drum, (sx * 0.12, 0.08 * math.cos(a), 0.08 * math.sin(a)))
    # Rope wraps, alternating shades so the coil reads.
    for k in range(9):
        solid(torus(0.09, 0.0165, 32, 8, axis='X'), TETHER_ROPE if k % 2 == 0 else TETHER_ROPE_DARK, drum, (-0.096 + k * 0.024, 0, 0))
    for k in range(8):
        solid(torus(0.105, 0.0155, 32, 8, axis='X'), TETHER_ROPE_DARK if k % 2 == 0 else TETHER_ROPE, drum, (-0.084 + k * 0.024, 0, 0))
    # A crank on the left cheek that turns with the drum.
    crank = empty('tether_crank', drum, (0.18, 0, 0))
    solid(box(0.02, 0.03, 0.12, bevel=0.008), TETHER_RED, crank, (0, 0, 0.04))
    solid(cylinder(0.022, 0.022, 0.05, 14, bevel=0.006, axis='X'), WHITE, crank, (0.03, 0, 0.09))
    solid(sphere(0.026, 14, 10), TETHER_RED, crank)

    # The launcher arm: over the right shoulder (-X), barrel pointing forward (-Y).
    shoulder = Vector((-0.13, 0.08, 0.13))
    elbow = Vector((-0.2, 0.06, 0.27))
    muzzle = Vector((-0.21, -0.2, 0.29))
    solid(sphere(0.04, 16, 10), NAVY, root, shoulder[:])
    solid(tube([shoulder[:], ((shoulder + elbow) / 2 + Vector((-0.01, 0.02, 0)))[:], elbow[:]], [0.026, 0.026, 0.024], 12),
          TETHER_GRAPE, root)
    solid(sphere(0.036, 16, 10), YELLOW, root, elbow[:])
    launcher = empty('tether_launcher', root, elbow[:])
    barrel_length = (muzzle - elbow).length
    direction = (muzzle - elbow).normalized()
    pitch = math.atan2(direction.z, -direction.y)
    barrel = empty('tether_barrel', launcher, (0, 0, 0), (pitch, 0, 0))
    solid(cylinder(0.058, 0.05, barrel_length, 24, bevel=0.01, axis='Y'), TETHER_PURPLE, barrel, (0, -barrel_length / 2, 0))
    solid(torus(0.058, 0.012, 24, 8, axis='Y'), TETHER_LIME, barrel, (0, -barrel_length * 0.25, 0))
    solid(torus(0.056, 0.012, 24, 8, axis='Y'), TETHER_LIME, barrel, (0, -barrel_length * 0.4, 0))
    solid(torus(0.052, 0.016, 24, 8, axis='Y'), YELLOW, barrel, (0, -barrel_length, 0))
    # A sight on top with a glowing lens, and a stubby grip fin underneath.
    solid(box(0.034, 0.1, 0.034, bevel=0.012), NAVY, barrel, (0, -barrel_length * 0.55, 0.065))
    solid(sphere(0.02, 12, 8), TETHER_LIME, barrel, (0, -barrel_length * 0.55 - 0.05, 0.068), emit=0.8)
    solid(slab([(0.0, 0.0), (0.06, 0.0), (0.04, -0.05), (0.0, -0.05)], 0.02, bevel=0.006, plane='XZ'), TETHER_GRAPE, barrel,
          (0, -barrel_length * 0.3, -0.05), (0, 0, math.pi / 2))
    empty('tether_muzzle', barrel, (0, -barrel_length - 0.02, 0))
    hook = empty('tether_hook', barrel, (0, -barrel_length - 0.06, 0))
    grapnel(hook)
    # Rope from the drum up into the barrel's breech.
    solid(tube([(-0.09, 0.2, 0.06), (-0.14, 0.17, 0.18), (-0.16, 0.12, 0.26), elbow[:]], [0.012] * 4, 8), TETHER_ROPE, root)
    return root


# ---------------------------------------------------------------- Comet: one big rocket

def build_comet():
    root = empty('comet')
    backplate(root, NAVY, COMET_CORAL)
    # Clamp arms from the plate to the rocket.
    for z in (-0.09, 0.1):
        solid(box(0.08, 0.1, 0.035, bevel=0.012), STEEL_DARK, root, (0, 0.08, z))
    body = empty('comet_body', root, (0, 0.18, 0.04))
    radius = 0.12
    solid(cylinder(radius, radius, 0.58, 32), COMET_SHELL, body, (0, 0, 0.0))
    # Coral stripes and yellow pinstripes.
    solid(cylinder(radius + 0.004, radius + 0.004, 0.08, 32), COMET_CORAL, body, (0, 0, 0.19))
    solid(cylinder(radius + 0.004, radius + 0.004, 0.05, 32), COMET_CORAL, body, (0, 0, -0.2))
    for z in (0.145, 0.235, -0.17, -0.23):
        solid(torus(radius + 0.004, 0.006, 32, 6), YELLOW, body, (0, 0, z))
    # Clamp bands with bolts.
    for z in (-0.09, 0.1):
        solid(torus(radius + 0.01, 0.013, 32, 8), NAVY, body, (0, 0, z - 0.04))
        bolt(body, (0, radius + 0.022, z - 0.04), 0.014, YELLOW)
    # Ogive nose cone with a tip ball.
    profile = [(radius, 0.0)]
    for i in range(1, 11):
        t = i / 10
        profile.append((radius * math.cos(t * math.pi / 2) ** 0.8, 0.3 * t))
    nose = lathe(profile, 32)
    solid(nose, COMET_CORAL, body, (0, 0, 0.29))
    solid(torus(radius - 0.004, 0.01, 32, 8), WHITE, body, (0, 0, 0.3))
    solid(sphere(0.03, 16, 10), YELLOW, body, (0, 0, 0.585))
    # Porthole facing the camera.
    solid(torus(0.048, 0.013, 24, 8, axis='Y'), YELLOW, body, (0, radius + 0.004, 0.03))
    glass = cylinder(0.044, 0.044, 0.012, 24, axis='Y')
    solid(glass, COMET_GLASS, body, (0, radius - 0.002, 0.03))
    solid(sphere(0.012, 10, 8), WHITE, body, (0.016, radius + 0.01, 0.045), emit=0.6)
    solid(sphere(0.006, 8, 6), WHITE, body, (-0.012, radius + 0.008, 0.02), emit=0.6)
    for k in range(6):
        a = math.tau * k / 6
        bolt(body, (0.062 * math.cos(a), radius + 0.002, 0.03 + 0.062 * math.sin(a)), 0.007, NAVY)
    # Three swept fins: back and both sides.
    fin = [(0.0, 0.08), (0.1, -0.08), (0.12, -0.2), (0.07, -0.2), (0.0, -0.13)]
    for angle in (90, 0, 180):
        holder = empty(f'comet_fin_{angle}', body, (0, 0, -0.14), (0, 0, math.radians(angle)))
        solid(slab([(x + radius - 0.01, z) for x, z in fin], 0.024, bevel=0.008), COMET_CORAL, holder)
        solid(slab([(x + radius + 0.08, z) for x, z in [(0.025, -0.19), (0.04, -0.2), (0.04, -0.215), (0.0, -0.215)]], 0.03, bevel=0.004),
              YELLOW, holder)
    # Engine skirt and bell nozzle.
    solid(lathe([(radius, 0.0), (radius * 0.98, -0.03), (radius * 0.78, -0.07)], 32), STEEL, body, (0, 0, -0.29))
    nozzle = empty('comet_nozzle', body, (0, 0, -0.36))
    bell_out = [(0.05, 0.0), (0.06, -0.04), (0.085, -0.09), (0.112, -0.13)]
    bell_in = [(r - 0.012, z) for r, z in reversed(bell_out)]
    solid(lathe(bell_out + bell_in + [(0.0, -0.005)], 28), STEEL_DARK, nozzle)
    solid(torus(0.112, 0.012, 28, 8), COMET_RED, nozzle, (0, 0, -0.13))
    glow = lathe([(0.0, -0.01), (0.04, -0.03), (0.075, -0.1), (0.0, -0.1)], 20)
    solid(glow, COMET_FIRE, nozzle, name='comet_glow', emit=2.0)
    empty('comet_flame_mount', nozzle, (0, 0, -0.12))
    return root


# ---------------------------------------------------------------- Keel: a dorsal fin on roller skates

def build_keel():
    root = empty('keel')
    backplate(root, KEEL_DEEP, KEEL_SKY, height=0.32)
    # A swept dorsal fin standing out from the spine, like a dinghy's keel turned to the sky.
    fin = empty('keel_fin', root, (0, 0.045, -0.13))
    outline = [(0.0, -0.02), (0.07, -0.02), (0.16, 0.08), (0.24, 0.3), (0.27, 0.42), (0.2, 0.4), (0.11, 0.26), (0.0, 0.2)]
    body = slab(outline, 0.03, bevel=0.009)
    bmesh.ops.rotate(body, verts=body.verts[:], cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, 'Z'))
    solid(body, KEEL_SKY, fin)
    # Orange leading edge and a white racing stripe on both faces.
    edge = slab([(0.17, 0.08), (0.255, 0.3), (0.28, 0.43), (0.255, 0.425), (0.225, 0.31), (0.15, 0.1)], 0.036, bevel=0.006)
    bmesh.ops.rotate(edge, verts=edge.verts[:], cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, 'Z'))
    solid(edge, KEEL_ORANGE, fin)
    stripe = slab([(0.06, 0.1), (0.15, 0.13), (0.19, 0.24), (0.16, 0.24), (0.12, 0.16), (0.05, 0.14)], 0.036, bevel=0.004)
    bmesh.ops.rotate(stripe, verts=stripe.verts[:], cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, 'Z'))
    solid(stripe, WHITE, fin)
    for z in (0.03, 0.15):
        bolt(fin, (0.018, 0.05, z), 0.011, YELLOW, 'X')
        bolt(fin, (-0.018, 0.05, z), 0.011, YELLOW, '-X')
    # Two stubby vents either side of the fin: the weak jets.
    for sx in (-1, 1):
        solid(cylinder(0.034, 0.03, 0.09, 18, bevel=0.006), STEEL, root, (sx * 0.075, 0.075, -0.05))
        solid(torus(0.032, 0.008, 18, 6), KEEL_ORANGE, root, (sx * 0.075, 0.075, -0.095))
        solid(cylinder(0.022, 0.022, 0.01, 14), INK, root, (sx * 0.075, 0.075, -0.1))
    # A skate truck across the bottom of the plate, with a fat roller at each end.
    solid(box(0.2, 0.04, 0.03, bevel=0.01), STEEL_DARK, root, (0, 0.07, -0.19))
    solid(box(0.05, 0.05, 0.04, bevel=0.012), KEEL_ORANGE, root, (0, 0.07, -0.18))
    for sx, tag in ((1, 'l'), (-1, 'r')):
        wheel = empty(f'keel_wheel_{tag}', root, (sx * 0.125, 0.07, -0.19))
        solid(cylinder(0.05, 0.05, 0.045, 24, bevel=0.012, axis='X'), KEEL_RUBBER, wheel)
        solid(cylinder(0.03, 0.03, 0.05, 18, bevel=0.006, axis='X'), KEEL_SKY, wheel)
        solid(cylinder(0.012, 0.012, 0.056, 10, axis='X'), YELLOW, wheel)
        # A notch on the tyre so the roll reads.
        solid(box(0.047, 0.012, 0.012, bevel=0.003), WHITE, wheel, (0, 0.0, 0.046))
    return root


build_kite()
build_anchor()
build_tether()
build_comet()
build_keel()

bpy.ops.export_scene.gltf(
    filepath=OUT, export_format='GLB', export_yup=True, export_apply=True, export_texcoords=False, export_normals=True,
    export_materials='EXPORT', export_animations=False, export_extras=False, export_cameras=False, export_lights=False,
)
print('wrote', OUT)
