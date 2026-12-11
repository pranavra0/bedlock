"""Paradiso's scenery models: sourced CC0 / CC-BY meshes, recolored to the region palettes.

    blender -b -P scripts/maps/build-paradiso-assets.py -- <download dir> [--only name,name]

The download dir holds the packs as ASSETS.md lists them:

    kaykit-city/      KayKit City Builder Bits 1.0 (git clone of KayKit-Game-Assets/KayKit-City-Builder-Bits-1.0)
    kenney-<kit>/     Kenney kits, unzipped into src/
    q-150/            Quaternius Ultimate Nature Pack, unzipped into src/
    polypizza/<id>.glb

For each model the script:
1. bakes its texture or material colors into per-corner vertex colors,
2. remaps those colors onto a region palette, keeping the source's light and shade inside each color,
3. drops materials, textures and UVs, so the client's toon shader and baked shadow draw it like the rest of the island,
4. splits turning parts (sails, wheels, fans) into their own nodes, each with its pivot at the node origin,
5. merges the models into a few GLBs under public/models/, one node per model, its base centered on the origin.

Gameplay collision stays authored in packages/content/maps/paradiso/island.ts. These meshes are dressing only.
"""
import bmesh
import bpy
import colorsys
import math
import os
import sys
from mathutils import Matrix, Vector

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'public', 'models')
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
if not argv:
    raise SystemExit(__doc__)
SRC = os.path.abspath(argv[0])
ONLY = set(argv[argv.index('--only') + 1].split(',')) if '--only' in argv else None


# --- Colors -------------------------------------------------------------------------------------------------------
def linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def srgb(c):
    c = max(0.0, c)
    return c * 12.92 if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055


def hexrgb(value):
    """A hex sRGB color as linear floats."""
    return np.array([linear(((value >> s) & 255) / 255) for s in (16, 8, 0)])


def luma(rgb):
    return float(rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722)


def role(rgb):
    """A coarse name for a linear color: neutrals by value, the rest by hue."""
    r, g, b = (srgb(c) for c in rgb)
    h, s, v = colorsys.rgb_to_hsv(r, g, b)
    if s < 0.16 or v < 0.12:
        return 'white' if v > 0.85 else 'light' if v > 0.62 else 'mid' if v > 0.36 else 'dark'
    if h < 0.035 or h >= 0.95:
        return 'red'
    if h < 0.11:
        return 'brown' if v < 0.58 else 'orange'
    if h < 0.19:
        return 'yellow' if v > 0.55 else 'olive'
    if h < 0.45:
        return 'green'
    if h < 0.53:
        return 'teal'
    if h < 0.72:
        return 'blue'
    if h < 0.85:
        return 'purple'
    return 'pink'


# --- Recolor rules ------------------------------------------------------------------------------------------------
# Each rule maps every face corner to a role, then each role to a target color. A corner keeps its light and shade
# relative to its role's mean, so gradients and two-tone details survive the recolor.
class Rule:
    def __init__(self, targets, keep_shade=(0.72, 1.18)):
        self.targets = {key: (hexrgb(value) if isinstance(value, int) else value) for key, value in targets.items()}
        self.keep_shade = keep_shade

    def roles(self, colors, cells, ups):
        return [role(c) for c in colors]

    def apply(self, colors, cells, ups):
        names = self.roles(colors, cells, ups)
        out = colors.copy()
        sums = {}
        for name, c in zip(names, colors):
            total, count = sums.get(name, (0.0, 0))
            sums[name] = (total + luma(c), count + 1)
        low, high = self.keep_shade
        for i, (name, c) in enumerate(zip(names, colors)):
            target = self.targets.get(name)
            if target is None:
                continue
            if isinstance(target, str):
                target = self.targets[target]
            mean = sums[name][0] / sums[name][1] or 1
            out[i] = target * min(high, max(low, luma(c) / mean))
        return out


class Roles(Rule):
    """By hue and value: any model."""


class KayKit(Rule):
    """KayKit City Builder Bits: by swatch in its 8x4 palette atlas, and whether a face points up."""
    walls = {(0, 5), (0, 6), (0, 7), (1, 2), (1, 3), (1, 4), (1, 5), (2, 0), (2, 1), (2, 2), (2, 3), (2, 7)}

    def __init__(self, roof, wall, wall2=None, trim=0xfff4e0, accent=0xe5533d, glass=0x9fd3ee, dark=0x3b4a6b):
        super().__init__({'roof': roof, 'cornice': roof, 'wall': wall, 'wall2': wall2 if wall2 is not None else wall,
                          'trim': trim, 'accent': accent, 'glass': glass, 'dark': dark}, keep_shade=(0.8, 1.12))
        self.cornice_shade = 0.82

    def roles(self, colors, cells, ups):
        # The building's first wall swatch, by area, takes `wall`; any other takes `wall2`.
        counts = {}
        for cell in cells:
            if cell in self.walls:
                counts[cell] = counts.get(cell, 0) + 1
        main = max(counts, key=counts.get) if counts else None
        names = []
        for cell, up in zip(cells, ups):
            if cell == (0, 2):
                names.append('roof' if up else 'cornice')
            elif cell in self.walls:
                names.append('wall' if cell == main else 'wall2')
            elif cell == (0, 1):
                names.append('trim')
            elif cell in {(1, 0), (1, 1), (3, 0), (3, 1)}:
                names.append('glass')
            elif cell in {(1, 4), (2, 6)}:
                names.append('accent')
            else:
                names.append('dark')
        return names

    def apply(self, colors, cells, ups):
        out = super().apply(colors, cells, ups)
        for i, name in enumerate(self.roles(colors, cells, ups)):
            if name == 'cornice':
                out[i] = out[i] * self.cornice_shade
        return out


class Keep(Rule):
    def __init__(self):
        super().__init__({})


# --- Region palettes (sRGB hex), after docs/paradiso-polish.md's color zones ---------------------------------------
TOMATO, SUNFLOWER, CREAM, MINT, PEACH, SKY, BUTTER, SALMON, LILAC = (
    0xe5533d, 0xf6c33a, 0xfbeed2, 0x8fd9b6, 0xf6b48a, 0x8cc4ee, 0xf7dc84, 0xf2928a, 0xc8b0ea)
NAVY, WHITE, HAZARD, CONCRETE = 0x2f3e6e, 0xf7f4ec, 0xff8a3d, 0xd9dde2
TURQUOISE, CORAL, APRICOT, CACTUS = 0x3cc7c0, 0xe8775a, 0xf3b27a, 0x4fae5a
MAGENTA, AMBER, TEAL_STONE = 0xe04fd0, 0xffb85c, 0x3e8f95
GOLD, LAWN = 0xf2c14e, 0x7ccf6a


# --- Loose-part selection, for turning parts ----------------------------------------------------------------------
class Part:
    """
    Loose parts matching `pick` become their own node, pivoting at the middle of their bounds, or at their top with
    `pivot='top'`. With `each`, every matching part becomes its own node, numbered round the model's y axis. Picks
    see bounds divided by the model's largest side, with the model's base centered on the origin, z up.
    """

    def __init__(self, name, pick, pivot='middle', each=False):
        self.name, self.pick, self.pivot, self.each = name, pick, pivot, each


def near(point, radius):
    point = Vector(point)
    return lambda part: (part['center'] - point).length < radius


# --- The models ---------------------------------------------------------------------------------------------------
kay = 'kaykit-city/src/addons/kaykit_city_builder_bits/Assets/gltf/'
fantasy = 'kenney-fantasy-town-kit/src/Models/GLB format/'
platformer = 'kenney-platformer-kit/src/Models/GLB format/'
suburban = 'kenney-city-kit-suburban/src/Models/GLB format/'
space = 'kenney-space-kit/src/Models/GLTF format/'
nature = 'q-150/src/OBJ/'
poly = 'polypizza/'


def building(name, letter, roof, wall, wall2=None):
    return dict(name=name, src=kay + 'building_%s_withoutBase.gltf' % letter, rule=KayKit(roof, wall, wall2))


def house(name, letter, roof, wall):
    return dict(name=name, src=suburban + 'building-type-%s.glb' % letter,
                rule=Roles({'green': roof, 'white': wall, 'light': wall, 'mid': 0x9aa6b8, 'dark': NAVY, 'blue': 0x9fd3ee}))


ASSETS = {
    # The toy town: chunky KayKit blocks with runnable flat roofs, recolored to cream, pastel walls and tomato or
    # sunflower roofs, plus a few pitched-roof houses and street pieces.
    'paradiso-town': [
        building('shop-a', 'A', TOMATO, MINT, CREAM),
        building('shop-b', 'B', SUNFLOWER, PEACH, SKY),
        building('shop-c', 'C', TOMATO, BUTTER),
        building('shop-d', 'D', SUNFLOWER, SKY, CREAM),
        building('shop-e', 'E', TOMATO, CREAM, SALMON),
        building('shop-f', 'F', SUNFLOWER, SALMON, MINT),
        building('shop-g', 'G', TOMATO, LILAC, BUTTER),
        building('shop-h', 'H', SUNFLOWER, MINT, PEACH),
        building('hall-a', 'E', SUNFLOWER, CREAM, MINT),
        building('hall-b', 'F', TOMATO, PEACH, CREAM),
        house('house-a', 'b', TOMATO, CREAM),
        house('house-b', 'f', SUNFLOWER, CREAM),
        dict(name='streetlight', src=kay + 'streetlight.gltf', rule=Roles({'light': NAVY, 'mid': NAVY, 'yellow': SUNFLOWER, 'olive': SUNFLOWER})),
        dict(name='watertower', src=kay + 'watertower.gltf', rule=Roles({'dark': TOMATO, 'mid': WHITE, 'light': WHITE, 'brown': TOMATO, 'red': TOMATO})),
        dict(name='fountain', src=fantasy + 'fountain-round-detail.glb', rule=Roles({'light': CREAM, 'white': CREAM, 'mid': 0xe9d9b8, 'blue': 0x7fd0e6, 'teal': 0x7fd0e6})),
        dict(name='tree-toy', src=platformer + 'tree.glb', rule=Roles({'green': 0x6cc46a, 'brown': 0xb9774a, 'orange': 0xc98552})),
        dict(name='car-taxi', src=kay + 'car_taxi.gltf', rule=Keep()),
        dict(name='car-hatchback', src=kay + 'car_hatchback.gltf', rule=Keep()),
        dict(name='bench', src=kay + 'bench.gltf', rule=Roles({'orange': TOMATO, 'brown': TOMATO, 'red': TOMATO, 'mid': NAVY, 'light': NAVY})),
    ],
    # Toy platforms: the Spire's pads and deck, the Garden's stepping stones.
    'paradiso-toys': [
        dict(name='pad-hex', src=platformer + 'block-grass-low-hexagon.glb', rule=Roles({'green': LAWN, 'teal': 0x4f9f4a, 'orange': 0xf7e2bc, 'brown': 0xe4c08e})),
        dict(name='pad-hex-tall', src=platformer + 'block-grass-overhang-hexagon.glb', rule=Roles({'green': LAWN, 'teal': 0x4f9f4a, 'orange': 0xf7e2bc, 'brown': 0xe4c08e})),
        dict(name='pad-square', src=platformer + 'block-grass-large.glb', rule=Roles({'green': LAWN, 'teal': 0x4f9f4a, 'orange': 0xf7e2bc, 'brown': 0xe4c08e})),
        dict(name='spring', src=platformer + 'spring.glb', rule=Roles({'red': TOMATO, 'orange': TOMATO, 'mid': NAVY, 'light': 0xb8c0d0, 'blue': 0xc9ced8})),
        dict(name='flag', src=platformer + 'flag.glb', rule=Roles({'red': TOMATO, 'orange': TOMATO, 'mid': NAVY, 'light': NAVY, 'blue': NAVY})),
    ],
    # One hero landmark per region, scaled up in the client.
    'paradiso-landmarks': [
        # The Spire: a red-and-white lattice mast, the Sunburst fan from a farm windpump turning at its top.
        dict(name='mast', src=poly + 'eWEYV9ppUjv.glb', rule=Roles({'red': TOMATO, 'orange': TOMATO, 'white': WHITE, 'light': WHITE, 'mid': 0xc9ced8, 'dark': NAVY})),
        dict(name='sunburst', src=poly + '6I2DF2AZDgB.glb', rule=Roles({'brown': SUNFLOWER, 'orange': SUNFLOWER, 'olive': TOMATO, 'yellow': SUNFLOWER, 'red': TOMATO, 'mid': TOMATO, 'dark': TOMATO, 'light': SUNFLOWER}),
             parts=[Part('fan', lambda p: p['max'].y < -0.1 and p['min'].z > 0.6)], parts_only=True, bake_light=True),
        dict(name='rocket', src=poly + 'dsjkFYy-rb0.glb', rule=Roles({'mid': WHITE, 'light': WHITE, 'white': WHITE, 'red': TOMATO, 'blue': SKY, 'teal': SKY})),
        dict(name='watermill', src=fantasy + 'watermill-wide.glb', rule=Roles({'orange': 0xb47a4e, 'brown': 0x8a5a3a, 'red': 0x8a5a3a, 'mid': 0x8a8f99, 'light': 0xc8ccd4}),
             parts=[Part('wheel', lambda p: True)], parts_only=True),
        dict(name='windmill', src=poly + 'WUbU1Nct2W.glb', rule=Roles({'red': SALMON, 'orange': 0xf2d39a, 'yellow': 0xf7e4b0, 'brown': 0xb9774a, 'light': CREAM, 'white': CREAM, 'mid': 0xd8c6a8, 'dark': 0x8a7f78}),
             parts=[Part('sails', lambda p: p['max'].y < -0.05 and p['max'].z > 0.5 and p['min'].z > 0.15)]),
        dict(name='cactus', src=poly + 'HsEJgRLQWX.glb', rule=Roles({'green': CACTUS, 'olive': CACTUS, 'dark': 0x2f7a45})),
        dict(name='blimp', src=poly + '45-KKnBcxvE.glb', rule=Roles({'white': WHITE, 'light': WHITE, 'mid': 0xc9ced8, 'dark': NAVY, 'red': HAZARD, 'blue': NAVY}), decimate=0.6,
             parts=[Part('hull', lambda p: True)], parts_only=True),
        dict(name='tree-giant', src=nature + 'CommonTree_1.obj', rule=Roles({'green': 0x74c95c, 'olive': 0x74c95c, 'teal': 0x74c95c, 'brown': 0x9a6440, 'dark': 0x7a4e34, 'orange': 0x9a6440})),
        dict(name='roots', src=nature + 'CommonTree_Dead_1.obj', flip=True,
             rule=Roles({'brown': 0x7a4e34, 'red': 0x7a4e34, 'dark': 0x5e3b28, 'orange': 0x8a5a3a, 'mid': 0x7a4e34})),
        dict(name='crystal', src=poly + 'pf5lzmgr2J.glb', rule=Roles({'purple': MAGENTA, 'pink': MAGENTA, 'blue': MAGENTA}), bake_light=True),
        dict(name='lighthouse', src=poly + '0t2ZYRBsqX-.glb', rule=Roles({'red': TOMATO, 'white': WHITE, 'light': WHITE, 'mid': 0xc9ced8, 'dark': NAVY, 'brown': 0x9a6440, 'orange': 0x9a6440})),
        dict(name='ferris', src=poly + '6CepsZjXBw.glb',
             rule=Roles({'blue': TOMATO, 'dark': SUNFLOWER, 'mid': SKY, 'white': WHITE}),
             parts=[Part('cabin', lambda p: p['count'] == 598, pivot='top', each=True),
                    Part('wheel', lambda p: p['min'].z > 0.15)]),
        dict(name='flag-giant', src=poly + 'hCznL0BXnD.glb', rule=Roles({'blue': HAZARD, 'purple': HAZARD, 'dark': WHITE, 'mid': WHITE})),
    ],
}


# --- Import and bake ----------------------------------------------------------------------------------------------
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def load(path):
    before = set(bpy.data.objects)
    if path.endswith('.obj'):
        bpy.ops.wm.obj_import(filepath=path)
    else:
        bpy.ops.import_scene.gltf(filepath=path)
    objects = [o for o in bpy.data.objects if o not in before]
    bpy.context.view_layer.update()
    return [o for o in objects if o.type == 'MESH']


def image_of(material):
    if not material or not material.use_nodes:
        return None
    for node in material.node_tree.nodes:
        if node.type == 'TEX_IMAGE' and node.image:
            return node.image
    return None


def base_color(material):
    if not material:
        return np.array([0.8, 0.8, 0.8])
    if material.use_nodes:
        for node in material.node_tree.nodes:
            if node.type == 'BSDF_PRINCIPLED':
                return np.array(node.inputs['Base Color'].default_value[:3])
    return np.array(material.diffuse_color[:3])


pixels_cache = {}


def pixels(image):
    if image.name not in pixels_cache:
        w, h = image.size
        data = np.array(image.pixels[:], dtype=np.float32).reshape(h, w, image.channels)
        if image.colorspace_settings.name == 'sRGB':
            data = data.copy()
            rgb = data[..., :3]
            data[..., :3] = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
        pixels_cache[image.name] = data
    return pixels_cache[image.name]


def bake(objects):
    """Per face corner: linear color, atlas cell (row from top, column) where textured, and whether its face is up."""
    records = []
    for o in objects:
        me = o.data
        uv = me.uv_layers.active.data if me.uv_layers.active else None
        attribute = me.color_attributes.active_color if me.color_attributes else None
        normal = o.matrix_world.to_3x3().inverted().transposed()
        for poly_ in me.polygons:
            material = me.materials[poly_.material_index] if me.materials else None
            image = image_of(material)
            up = (normal @ poly_.normal).normalized().z > 0.9
            for loop in poly_.loop_indices:
                cell = None
                if image and uv:
                    data = pixels(image)
                    h, w = data.shape[:2]
                    # Corners often sit on a swatch's edge: sample a little in toward the face's middle, and take
                    # the face's middle for its cell.
                    fu = sum(uv[l].uv[0] for l in poly_.loop_indices) / poly_.loop_total
                    fv = sum(uv[l].uv[1] for l in poly_.loop_indices) / poly_.loop_total
                    u, v = uv[loop].uv
                    u, v = u + (fu - u) * 0.2, v + (fv - v) * 0.2
                    color = data[int((v % 1) * h) % h, int((u % 1) * w) % w, :3].astype(float)
                    cell = (int((1 - fv % 1) * 4), int(fu % 1 * 8))
                    if material.use_nodes:
                        for node in material.node_tree.nodes:
                            if node.type == 'BSDF_PRINCIPLED' and not node.inputs['Base Color'].is_linked:
                                color = color * np.array(node.inputs['Base Color'].default_value[:3])
                else:
                    color = base_color(material)
                if attribute is not None:
                    value = attribute.data[loop if attribute.domain == 'CORNER' else me.loops[loop].vertex_index].color
                    color = color * np.array(value[:3])
                records.append((o, loop, color, cell, up))
    return records


def recolor(objects, rule):
    records = bake(objects)
    colors = np.array([r[2] for r in records]) if records else np.zeros((0, 3))
    out = rule.apply(colors, [r[3] for r in records], [r[4] for r in records])
    if os.environ.get('PARADISO_ASSETS_DEBUG'):
        names = rule.roles(colors, [r[3] for r in records], [r[4] for r in records])
        summary = {}
        for name, color in zip(names, colors):
            summary.setdefault(name, []).append(color)
        for name, group in summary.items():
            mean = sum(group) / len(group)
            print('    %-8s %5d  #%s' % (name, len(group), ''.join('%02x' % round(srgb(c) * 255) for c in mean)))
    by_object = {}
    for (o, loop, _, _, _), color in zip(records, out):
        by_object.setdefault(o, {})[loop] = color
    for o, loops in by_object.items():
        me = o.data
        for name in [a.name for a in me.color_attributes]:
            me.color_attributes.remove(me.color_attributes[name])
        attribute = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
        flat = np.zeros(len(me.loops) * 4, dtype=np.float32)
        for loop, color in loops.items():
            flat[loop * 4:loop * 4 + 3] = color
            flat[loop * 4 + 3] = 1
        attribute.data.foreach_set('color', flat)
        me.color_attributes.active_color = attribute
        me.materials.clear()
        for layer in list(me.uv_layers):
            me.uv_layers.remove(layer)


def join(objects, name):
    for o in objects:
        o.select_set(False)
    if not objects:
        return None
    bpy.context.view_layer.objects.active = objects[0]
    for o in objects:
        o.select_set(True)
    if len(objects) > 1:
        bpy.ops.object.join()
    merged = bpy.context.view_layer.objects.active
    merged.select_set(True)
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    merged.name = name
    merged.select_set(False)
    return merged


def loose_parts(obj):
    """Each connected piece of `obj`, joined where faces share a vertex position: flat-shaded models split their
    vertices per face, so topology alone would make every face its own piece."""
    me = obj.data
    parent = list(range(len(me.polygons)))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    owner = {}
    for face in me.polygons:
        for index in face.vertices:
            key = tuple(round(c, 4) for c in me.vertices[index].co)
            if key in owner:
                a, b = find(owner[key]), find(face.index)
                if a != b:
                    parent[a] = b
            else:
                owner[key] = face.index
    groups = {}
    for face in me.polygons:
        groups.setdefault(find(face.index), []).append(face.index)
    parts = []
    for faces in groups.values():
        points = [me.vertices[v].co for i in faces for v in me.polygons[i].vertices]
        low = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
        high = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
        parts.append({'faces': faces, 'count': len(faces), 'min': low, 'max': high, 'center': (low + high) / 2})
    return parts


def tag(obj, groups):
    """Marks each face with the number of the group it belongs to, 0 for none: indices shift as parts separate."""
    attribute = obj.data.attributes.get('part') or obj.data.attributes.new('part', 'INT', 'FACE')
    values = [0] * len(obj.data.polygons)
    for number, faces in enumerate(groups, 1):
        for index in faces:
            values[index] = number
    attribute.data.foreach_set('value', values)


def separate(obj, number, name):
    """Moves the faces tagged `number` out of `obj` into a new object."""
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='DESELECT')
    bpy.ops.object.mode_set(mode='OBJECT')
    values = obj.data.attributes['part'].data
    for face in obj.data.polygons:
        face.select = values[face.index].value == number
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.separate(type='SELECTED')
    bpy.ops.object.mode_set(mode='OBJECT')
    part = [o for o in bpy.context.selected_objects if o != obj][0]
    part.name = name
    part.select_set(False)
    return part


def set_origin(obj, point):
    offset = Matrix.Translation(-point)
    obj.data.transform(offset)
    obj.location = point


def build(asset):
    reset()
    objects = load(os.path.join(SRC, asset['src']))
    recolor(objects, asset['rule'])
    model = join(objects, asset['name'] + '.body')
    if asset.get('bake_light'):
        # Drawn unlit, a glowing model would lose its facets: bake a soft light from above into its colors.
        light = Vector((0.35, -0.45, 0.82)).normalized()
        attribute = model.data.color_attributes['Col']
        for face in model.data.polygons:
            shade = 0.55 + 0.45 * max(0.0, face.normal.dot(light))
            for loop in face.loop_indices:
                color = attribute.data[loop].color
                attribute.data[loop].color = (color[0] * shade, color[1] * shade, color[2] * shade, 1)
    if asset.get('flip'):
        # Upside down: a dead tree's branches become roots hanging below an island.
        model.data.transform(Matrix.Rotation(math.pi, 4, 'X'))
    if asset.get('decimate'):
        modifier = model.modifiers.new('decimate', 'DECIMATE')
        modifier.ratio = asset['decimate']
        bpy.context.view_layer.objects.active = model
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    # Normalize: the base's middle at the origin.
    points = [v.co for v in model.data.vertices]
    low = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
    high = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
    model.data.transform(Matrix.Translation(-Vector(((low.x + high.x) / 2, (low.y + high.y) / 2, low.z))))
    scale = high - low
    nodes = [model]
    size = max(scale)
    for spec in asset.get('parts', []):
        chosen = []
        for part in loose_parts(model):
            scaled = {key: part[key] / size for key in ('min', 'max', 'center')}
            scaled['count'] = part['count']
            if spec.pick(scaled):
                chosen.append(part)
        if not chosen:
            print('!! no faces for part', spec.name, 'of', asset['name'])
            continue
        if spec.each:
            middle = sum((part['center'] for part in chosen), Vector()) / len(chosen)
            chosen.sort(key=lambda part: math.atan2(part['center'].z - middle.z, part['center'].x - middle.x))
            groups = [(spec.name + str(k), [part]) for k, part in enumerate(chosen)]
        else:
            groups = [(spec.name, chosen)]
        tag(model, [[i for part in group for i in part['faces']] for _, group in groups])
        for number, (name, group) in enumerate(groups, 1):
            piece = separate(model, number, asset['name'] + '.' + name)
            points = [v.co for v in piece.data.vertices]
            low = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
            high = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
            pivot = (low + high) / 2
            if spec.pivot == 'top':
                pivot.z = high.z
            set_origin(piece, pivot)
            nodes.append(piece)
    if asset.get('parts_only'):
        # Only the turning parts are wanted: drop the rest.
        bpy.data.objects.remove(model)
        nodes = nodes[1:]
    for node in nodes:
        print('  %s: %d triangles' % (node.name, sum(len(p.vertices) - 2 for p in node.data.polygons)))
    path = os.path.join(SRC, '.built', asset['name'] + '.blend')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=path)
    return path


def export(name, assets):
    reset()
    for asset in assets:
        path = build_paths[asset['name']]
        with bpy.data.libraries.load(path) as (source, target):
            target.objects = [n for n in source.objects]
        holder = bpy.data.objects.new(asset['name'], None)
        bpy.context.scene.collection.objects.link(holder)
        for obj in target.objects:
            if obj is None or obj.type != 'MESH':
                continue
            bpy.context.scene.collection.objects.link(obj)
            obj.parent = holder
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(OUT, name + '.glb'), export_format='GLB', use_selection=True,
        export_materials='NONE', export_vertex_color='ACTIVE', export_all_vertex_colors=False,
        export_texcoords=False, export_normals=True, export_yup=True, export_apply=True,
    )
    print('wrote', name + '.glb')


build_paths = {}
for group, assets in ASSETS.items():
    chosen = [a for a in assets if not ONLY or a['name'] in ONLY or group in ONLY]
    if not chosen:
        continue
    for asset in assets:
        print('building', asset['name'])
        build_paths[asset['name']] = build(asset)
    export(group, assets)
