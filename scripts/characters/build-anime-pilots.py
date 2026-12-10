"""Build the anime pilot bodies and the hair library from the VRoid CC0 samples.

    git show deb76be:public/models/pilot.glb > /tmp/rig.glb
    python3 scripts/characters/build-anime-pilots.py <vroid dir> /tmp/rig.glb public/models

<vroid dir> holds the VRoid Studio sample .vrm files (VRoid Project, CC0; see
ASSETS.md). The rig is the Quaternius Universal Base Characters pilot whose
skeleton and clips the game is written against; commit deb76be is the last
one where public/models/pilot.glb was that rig.

Writes pilot.glb (body A, with the clips), pilot-b.glb (body B) and hair.glb.

Bodies. Each VRoid base body is turned to face +Z, scaled to pilot height and
posed so its limb bones point the way the rig's do. The rig's bone names,
hierarchy and rest orientations are then given to it, with joints at the VRoid
body's own positions: the rig's clips carry over as local rotations and the
anime proportions stay. Clothes, hair and the painted eyes, brows and mouth
are dropped; the game layers its own clothes and draws the face. Face and
body share one material on a 2:1 atlas whose alpha marks the base layer
(underwear and socks, 128) apart from skin (255) for recolouring.

Hair. Each sample's hair (and its back-hair cap) becomes a rigid mesh in the
head bone's frame, fitted to body A's head. Textures become greyscale shading
so the game can dye it; `_TIP` is 0 at the scalp and 1 at the ends.
"""
import io
import os
import sys

import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, os.path.dirname(__file__))
from gltf import Gltf, Writer, arc, matrix_quat  # noqa: E402

source_dir, rig_path, out_dir = sys.argv[1:4]

TURN = np.diag([-1.0, 1.0, -1.0])  # VRM 0.x faces -Z; the rig faces +Z.
# The face layout draws each eye about 1.8 eye sizes wide; this maps the sample's eye-white half-width to that size.
EYE_SCALE = 0.62

BODIES = {
    # bust: growth about each bust bone at full bust weight.
    'pilot': {'source': 'Base_Female.vrm', 'height': 1.70, 'bust': 0.32},
    'pilot-b': {'source': 'Base_Male.vrm', 'height': 1.80},
}

# Hair styles: id -> source sample.
HAIR = {
    'bob': 'AvatarSample_D.vrm',
    'pixie': 'AvatarSample_D_Darkness.vrm',
    'fluffy': 'AvatarSample_E.vrm',
    'tufts': 'AvatarSample_F.vrm',
    'flowing': 'AvatarSample_G.vrm',
    'twintails': 'HairSample_Female.vrm',
    'messy': 'HairSample_Male.vrm',
    'swept': 'Sakurada Fumiriya.vrm',
    'hime': 'Sendagaya Shino.vrm',
}


def bone_map():
    mapping = {'root': 'Root', 'pelvis': 'J_Bip_C_Hips', 'spine_01': 'J_Bip_C_Spine', 'spine_02': 'J_Bip_C_Chest',
               'spine_03': 'J_Bip_C_UpperChest', 'neck_01': 'J_Bip_C_Neck', 'Head': 'J_Bip_C_Head'}
    for side, S in (('l', 'L'), ('r', 'R')):
        mapping.update({
            f'clavicle_{side}': f'J_Bip_{S}_Shoulder', f'upperarm_{side}': f'J_Bip_{S}_UpperArm',
            f'lowerarm_{side}': f'J_Bip_{S}_LowerArm', f'hand_{side}': f'J_Bip_{S}_Hand',
            f'thigh_{side}': f'J_Bip_{S}_UpperLeg', f'calf_{side}': f'J_Bip_{S}_LowerLeg',
            f'foot_{side}': f'J_Bip_{S}_Foot', f'ball_{side}': f'J_Bip_{S}_ToeBase',
            f'ball_leaf_{side}': f'J_Bip_{S}_ToeBase_end',
        })
        for finger, name in (('index', 'Index'), ('middle', 'Middle'), ('ring', 'Ring'), ('pinky', 'Little'),
                             ('thumb', 'Thumb')):
            for k in (1, 2, 3):
                mapping[f'{finger}_0{k}_{side}'] = f'J_Bip_{S}_{name}{k}'
            mapping[f'{finger}_04_leaf_{side}'] = f'J_Bip_{S}_{name}3_end'
    return mapping


MAP = bone_map()
# Limb bones posed to the rig's direction, each toward the named child.
AIM = {}
for side in 'lr':
    AIM.update({f'upperarm_{side}': f'lowerarm_{side}', f'lowerarm_{side}': f'hand_{side}',
                f'hand_{side}': f'middle_01_{side}', f'thigh_{side}': f'calf_{side}', f'calf_{side}': f'foot_{side}',
                f'foot_{side}': f'ball_{side}', f'ball_{side}': f'ball_leaf_{side}'})
    for finger in ('index', 'middle', 'ring', 'pinky', 'thumb'):
        for k in (1, 2, 3):
            AIM[f'{finger}_0{k}_{side}'] = f'{finger}_0{k + 1}_{side}' if k < 3 else f'{finger}_04_leaf_{side}'

rig = Gltf(rig_path)
rig_skin = rig.json['skins'][0]
rig_joints = [rig.names[j] for j in rig_skin['joints']]
assert set(rig_joints) == set(MAP), set(rig_joints) ^ set(MAP)
rig_world = {name: rig.world(rig.node(name)) for name in rig_joints}
rig_parent = {name: (rig.names[rig.parent[rig.node(name)]] if rig.names[rig.parent[rig.node(name)]] in MAP else None)
              for name in rig_joints}
order = []  # Parents before children.
pending = [name for name in rig_joints if rig_parent[name] is None]
while pending:
    name = pending.pop(0)
    order.append(name)
    pending += [child for child in rig_joints if rig_parent[child] == name]


def png(image):
    buffer = io.BytesIO()
    image.save(buffer, 'PNG', optimize=True)
    return buffer.getvalue()


def mapped_bone(vrm, node):
    """The rig bone a VRoid node's weights belong to: itself if mapped, else its nearest mapped ancestor."""
    inverse = {v: k for k, v in MAP.items()}
    while True:
        name = vrm.names[node]
        if name in inverse:
            return inverse[name]
        node = vrm.parent[node]


def gather(vrm, mesh_name, keep):
    """Vertices and triangles of a mesh's primitives whose material name passes `keep`, compacted."""
    mesh = next(m for m in vrm.json['meshes'] if m['name'].split('.')[0] == mesh_name)
    node = next(i for i, n in enumerate(vrm.nodes) if n.get('mesh') == vrm.json['meshes'].index(mesh))
    assert np.allclose(vrm.world(node), np.eye(4))
    primitives = [p for p in mesh['primitives'] if keep(vrm.json['materials'][p['material']]['name'])]
    if not primitives:
        return None
    attributes = primitives[0]['attributes']
    assert all(p['attributes'] == attributes for p in primitives), 'primitives do not share vertices'
    groups = [(vrm.json['materials'][p['material']]['name'], vrm.accessor(p['indices']).reshape(-1, 3), p['material'])
              for p in primitives]
    used = np.unique(np.concatenate([g[1].ravel() for g in groups]))
    remap = np.full(vrm.json['accessors'][attributes['POSITION']]['count'], -1)
    remap[used] = np.arange(len(used))
    skin = vrm.json['skins'][vrm.nodes[node]['skin']]
    joint_bones = [mapped_bone(vrm, j) for j in skin['joints']]
    joints = vrm.accessor(attributes['JOINTS_0'])[used]
    weights = vrm.accessor(attributes['WEIGHTS_0'])[used].astype(float)
    return {
        'position': vrm.accessor(attributes['POSITION'])[used].astype(float),
        'normal': vrm.accessor(attributes['NORMAL'])[used].astype(float),
        'uv': vrm.accessor(attributes['TEXCOORD_0'])[used].astype(float),
        'bones': [[joint_bones[j] for j in row] for row in joints],
        'sources': [[vrm.names[skin['joints'][j]] for j in row] for row in joints],
        'weights': weights,
        'groups': [(name, remap[tris], material) for name, tris, material in groups],
    }


def shape_bust(vrm, part, growth):
    """Grows the chest about each side's bust bone, weighted by the sample's own bust skinning."""
    positions = part['position']
    moved = np.zeros(len(positions), bool)
    for side in 'LR':
        names = {f'J_Sec_{side}_Bust1', f'J_Sec_{side}_Bust2'}
        center = vrm.world(vrm.node(f'J_Sec_{side}_Bust1'))[:3, 3]
        for v, (sources, weights) in enumerate(zip(part['sources'], part['weights'])):
            w = sum(weight for source, weight in zip(sources, weights) if source in names)
            if w > 0:
                positions[v] = center + (positions[v] - center) * (1 + growth * w)
                moved[v] = True
    recompute_normals(part, moved)


def recompute_normals(part, moved):
    """Area-weighted normals for moved vertices, welded across UV seams."""
    p = part['position']
    tris = np.concatenate([g[1] for g in part['groups']])
    face_n = np.cross(p[tris[:, 1]] - p[tris[:, 0]], p[tris[:, 2]] - p[tris[:, 0]])
    keys = {tuple(np.round(x, 5)) for x in p[moved]}
    welded = {}
    for corner in range(3):
        for t, v in enumerate(tris[:, corner]):
            key = tuple(np.round(p[v], 5))
            if key in keys:
                welded[key] = welded.get(key, 0) + face_n[t]
    for v in np.nonzero(moved)[0]:
        n = welded[tuple(np.round(p[v], 5))]
        part['normal'][v] = n / np.linalg.norm(n)


def face_width(vrm):
    """Width of the face proper: the largest skin primitive, leaving out the ears (elf ears on some samples)."""
    face = gather(vrm, 'Face', lambda name: 'Face_00_SKIN' in name)
    largest = max((tris for _, tris, _ in face['groups']), key=lambda tris: len(np.unique(tris)))
    return np.ptp(face['position'][np.unique(largest), 0])


# Bodies -------------------------------------------------------------------

def clean_face(image):
    """Paints out the sample's eye sockets, brows and mouth; keeps the nose."""
    rgb = np.asarray(image.convert('RGB'), dtype=float)
    h, w, _ = rgb.shape
    blur = np.asarray(image.convert('RGB').filter(ImageFilter.GaussianBlur(w / 40)), dtype=float)
    diff = np.abs(rgb - blur).sum(2)
    yy, xx = np.mgrid[0:h, 0:w] / np.array([h, w])[:, None, None]
    features = (diff > 10) & (xx > 0.15) & (xx < 0.85) & (yy > 0.38) & (yy < 0.82)
    nose = (np.abs(xx - 0.5) < 0.035) & (yy > 0.6) & (yy < 0.71)
    features &= ~nose
    mask = Image.fromarray((features * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(21))
    mask = np.asarray(mask.filter(ImageFilter.GaussianBlur(4)), dtype=float) / 255
    keep = 1 - (mask > 0.02)
    # Normalised convolution: fill the holes from the surrounding skin.
    filled = rgb.copy()
    for radius in (w / 60, w / 30, w / 15):
        weight = np.asarray(Image.fromarray((keep * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(radius)),
                            dtype=float)[..., None] / 255
        sums = np.stack([np.asarray(Image.fromarray((filled[..., c] * keep).clip(0, 255).astype(np.uint8))
                                    .filter(ImageFilter.GaussianBlur(radius)), dtype=float) for c in range(3)], -1)
        estimate = sums / np.maximum(weight, 1e-3)
        hole = (keep == 0) & (weight[..., 0] > 0.05)
        filled[hole] = estimate[hole]
        keep = np.where(hole, 1, keep)
    out = rgb * (1 - mask[..., None]) + filled * mask[..., None]
    return Image.fromarray(out.clip(0, 255).astype(np.uint8))


def layer_alpha(image):
    """255 for skin, 128 for the base layer: white or black cloth, unlike the peach skin."""
    rgb = np.asarray(image.convert('RGB'), dtype=float) / 255
    high, low = rgb.max(2), rgb.min(2)
    saturation = np.where(high > 0, (high - low) / np.maximum(high, 1e-6), 0)
    lum = rgb @ np.array([0.299, 0.587, 0.114])
    cloth = (saturation < 0.12) | (lum < 0.3)
    return np.where(cloth, 128, 255).astype(np.uint8)


def build_body(key, spec):
    vrm = Gltf(os.path.join(source_dir, spec['source']))
    vrm_world = {name: vrm.world(vrm.node(MAP[name])) for name in rig_joints}
    for i, node in enumerate(vrm.nodes):
        assert np.allclose(node.get('rotation', [0, 0, 0, 1]), [0, 0, 0, 1]), 'expected an unrotated VRoid rest pose'
    top = max(vrm.json['accessors'][p['attributes']['POSITION']]['max'][1]
              for m in vrm.json['meshes'] for p in m['primitives'])
    scale = spec['height'] / top
    frame = TURN * scale
    rest = {name: frame @ vrm_world[name][:3, 3] for name in rig_joints}
    rig_rest = {name: rig_world[name][:3, 3] for name in rig_joints}

    # Pose the limbs onto the rig's directions.
    pose = {}
    posed = {}
    for name in order:
        parent = rig_parent[name]
        inherited = pose[parent] if parent else np.eye(3)
        if name in AIM:
            child = AIM[name]
            turn = arc(inherited @ (rest[child] - rest[name]), rig_rest[child] - rig_rest[name])
            pose[name] = turn @ inherited
        else:
            pose[name] = inherited
        posed[name] = rest[name] if parent is None else posed[parent] + pose[parent] @ (rest[name] - rest[parent])

    def skin(part):
        """Turns, scales and poses a gathered part; merges its weights onto rig bones."""
        p = part['position'] @ frame.T
        n = part['normal'] @ TURN.T
        out_p = np.zeros_like(p)
        out_n = np.zeros_like(n)
        joints = np.zeros((len(p), 4), np.uint8)
        weights = np.zeros((len(p), 4), np.float32)
        for v in range(len(p)):
            merged = {}
            for bone, w in zip(part['bones'][v], part['weights'][v]):
                if w > 0:
                    merged[bone] = merged.get(bone, 0) + w
            top4 = sorted(merged.items(), key=lambda item: -item[1])[:4]
            total = sum(w for _, w in top4)
            for slot, (bone, w) in enumerate(top4):
                w /= total
                out_p[v] += w * (posed[bone] + pose[bone] @ (p[v] - rest[bone]))
                out_n[v] += w * (pose[bone] @ n[v])
                joints[v, slot] = rig_joints.index(bone)
                weights[v, slot] = w
        out_n /= np.linalg.norm(out_n, axis=1, keepdims=True)
        return out_p, out_n, joints, weights

    body = gather(vrm, 'Body', lambda name: 'Body_00_SKIN' in name)
    face = gather(vrm, 'Face', lambda name: 'Face_00_SKIN' in name)
    eyes = gather(vrm, 'Face', lambda name: 'EyeWhite' in name)
    if spec.get('bust'):
        shape_bust(vrm, body, spec['bust'])

    body_tex = Image.open(io.BytesIO(vrm.texture_image(body['groups'][0][2]))).convert('RGB').resize((1024, 1024),
                                                                                                     Image.LANCZOS)
    face_tex = Image.open(io.BytesIO(vrm.texture_image(face['groups'][0][2]))).convert('RGB').resize((1024, 1024),
                                                                                                     Image.LANCZOS)
    face_tex = clean_face(face_tex)
    atlas = Image.new('RGBA', (2048, 1024))
    atlas.paste(body_tex, (0, 0))
    atlas.paste(face_tex, (1024, 0))
    alpha = np.full((1024, 2048), 255, np.uint8)
    alpha[:, :1024] = layer_alpha(body_tex)
    atlas.putalpha(Image.fromarray(alpha))

    parts = []
    for part, offset in ((body, 0.0), (face, 0.5), (eyes, None)):
        p, n, j, w = skin(part)
        uv = part['uv'].copy()
        if offset is None:
            # The face has holes where the sample's eyeballs sat: close them with the eye whites, painted as skin.
            uv[:] = (0.75, 0.47)
        else:
            uv[:, 0] = uv[:, 0] * 0.5 + offset
        parts.append((p, n, uv, j, w, np.concatenate([g[1] for g in part['groups']])))
    base = 0
    merged = []
    for p, n, uv, j, w, tris in parts:
        merged.append((p, n, uv, j, w, tris + base))
        base += len(p)
    position, normal, uv, joints, weights, triangles = (np.concatenate([m[k] for m in merged]) for k in range(6))

    # Where the drawn face puts its eyes: the sample's eye whites, as the anime face layout reads them.
    eye_p = skin(eyes)[0]
    left = eye_p[eye_p[:, 0] > 0]
    anime_face = {'eyeX': float((left[:, 0].min() + left[:, 0].max()) / 2),
                  'eyeY': float((left[:, 1].min() + left[:, 1].max()) / 2),
                  'eyeSize': float(np.ptp(left[:, 0]) / 2 * EYE_SCALE)}

    # Skeleton: the rig's orientations at the posed VRoid joints.
    globals_ = {}
    for name in rig_joints:
        matrix = np.eye(4)
        rotation = rig_world[name][:3, :3]
        rotation = rotation / np.linalg.norm(rotation, axis=0)
        matrix[:3, :3] = rotation
        matrix[:3, 3] = posed[name]
        globals_[name] = matrix

    writer = Writer()
    J = writer.json
    node_of = {}
    for name in order:
        node_of[name] = len(J['nodes'])
        J['nodes'].append({'name': name})
    for name in order:
        parent = rig_parent[name]
        local = np.linalg.inv(globals_[parent]) @ globals_[name] if parent else globals_[name]
        node = J['nodes'][node_of[name]]
        node['translation'] = [float(x) for x in local[:3, 3]]
        node['rotation'] = [float(x) for x in matrix_quat(local[:3, :3])]
        children = [node_of[c] for c in rig_joints if rig_parent[c] == name]
        if children:
            node['children'] = children
    inverse_bind = np.stack([np.linalg.inv(globals_[name]).T for name in rig_joints]).astype(np.float32).reshape(-1, 16)
    J['skins'] = [{'joints': [node_of[name] for name in rig_joints], 'inverseBindMatrices': writer.accessor(inverse_bind),
                   'skeleton': node_of['root']}]
    atlas_texture = writer.texture(png(atlas), f'{key}-atlas')
    J['materials'] = [
        {'name': 'Pilot_Body', 'pbrMetallicRoughness': {'baseColorTexture': {'index': atlas_texture},
                                                        'metallicFactor': 0, 'roughnessFactor': 1}},
    ]

    def skinned_mesh(name, p, n, uv, j, w, tris, material, extras=None):
        attributes = {'POSITION': writer.accessor(p.astype(np.float32), 34962, minmax=True),
                      'NORMAL': writer.accessor(n.astype(np.float32), 34962),
                      'JOINTS_0': writer.accessor(j, 34962), 'WEIGHTS_0': writer.accessor(w, 34962)}
        if uv is not None:
            attributes['TEXCOORD_0'] = writer.accessor(uv.astype(np.float32), 34962)
        J['meshes'].append({'name': name, 'primitives': [{
            'attributes': attributes, 'indices': writer.accessor(tris.astype(np.uint32).ravel(), 34963),
            'material': material}]})
        node = {'name': name, 'mesh': len(J['meshes']) - 1, 'skin': 0}
        if extras:
            node['extras'] = extras
        J['nodes'].append(node)
        return len(J['nodes']) - 1

    width = face_width(vrm) * scale
    body_node = skinned_mesh('Pilot_Body', position, normal, uv, joints, weights, triangles, 0,
                             {'anime': True, 'faceWidth': float(width), 'animeFace': anime_face})
    J['nodes'].append({'name': 'Armature', 'children': [node_of['root'], body_node]})
    J['scenes'] = [{'nodes': [len(J['nodes']) - 1]}]
    J['scene'] = 0

    if key == 'pilot':
        add_clips(writer, node_of, globals_, rig_rest, posed)
    path = os.path.join(out_dir, key + '.glb')
    writer.save(path)
    print('wrote', path, f'{os.path.getsize(path) / 1e6:.1f} MB', len(position), 'vertices; face width', round(width, 4))
    return {'head': posed['Head'], 'faceWidth': width}


def add_clips(writer, node_of, globals_, rig_rest, posed):
    """Copies the rig's clips: rotations as authored, pelvis travel scaled to the new hips, other translation dropped."""
    J = writer.json
    J['animations'] = []
    pelvis = rig.node('pelvis')
    rig_local = np.array(rig.nodes[pelvis].get('translation', [0, 0, 0]))
    new_local = (np.linalg.inv(globals_['root']) @ globals_['pelvis'])[:3, 3]
    ratio = posed['pelvis'][1] / rig_rest['pelvis'][1]
    for animation in rig.json['animations']:
        channels = []
        samplers = []
        for channel in animation['channels']:
            target = rig.names[channel['target']['node']]
            path = channel['target']['path']
            if target not in node_of or path == 'scale' or (path == 'translation' and target != 'pelvis'):
                continue
            sampler = animation['samplers'][channel['sampler']]
            times = rig.accessor(sampler['input']).astype(np.float32)
            values = rig.accessor(sampler['output']).astype(np.float32)
            if path == 'translation':
                values = (new_local + (values - rig_local) * ratio).astype(np.float32)
            samplers.append({'input': writer.accessor(times.ravel(), minmax=True),
                             'output': writer.accessor(values), 'interpolation': sampler.get('interpolation', 'LINEAR')})
            channels.append({'sampler': len(samplers) - 1, 'target': {'node': node_of[target], 'path': path}})
        J['animations'].append({'name': animation['name'], 'channels': channels, 'samplers': samplers})


# Hair ---------------------------------------------------------------------

def build_hair(fit):
    writer = Writer()
    J = writer.json
    textures = {}
    roots = []
    for style, source in HAIR.items():
        vrm = Gltf(os.path.join(source_dir, source))
        head = vrm.world(vrm.node('J_Bip_C_Head'))[:3, 3]
        scale = fit['faceWidth'] / face_width(vrm)
        parts = [gather(vrm, 'Hair001', lambda name: True), gather(vrm, 'Body', lambda name: 'HAIR' in name)]
        by_material = {}
        for part in parts:
            if part is None:
                continue
            p = (part['position'] - head) @ TURN.T * scale
            n = part['normal'] @ TURN.T
            for name, tris, material in part['groups']:
                by_material.setdefault(material, []).append((p, n, part['uv'], tris))
        primitives = []
        all_points = np.concatenate([g[0] for groups in by_material.values() for g in groups])
        crown = np.array([0, all_points[:, 1].max() - 0.09, 0])
        reach = np.linalg.norm(all_points - crown, axis=1).max()
        for material, groups in sorted(by_material.items()):
            ps, ns, uvs, tris, base = [], [], [], [], 0
            for p, n, uv, t in groups:
                used = np.unique(t)
                remap = np.full(len(p), -1)
                remap[used] = np.arange(len(used)) + base
                ps.append(p[used]); ns.append(n[used]); uvs.append(uv[used]); tris.append(remap[t])
                base += len(used)
            p, n, uv, t = (np.concatenate(x) for x in (ps, ns, uvs, tris))
            n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
            distance = np.linalg.norm(p - crown, axis=1)
            tip = np.clip((distance - 0.12) / max(reach - 0.12, 0.02), 0, 1).astype(np.float32)
            info = vrm.json['materials'][material]
            source_tex = info['pbrMetallicRoughness']['baseColorTexture']['index']
            key = (source, source_tex)
            if key not in textures:
                image = Image.open(io.BytesIO(vrm.texture_image(material))).convert('RGBA')
                image = image.resize((512, 512), Image.LANCZOS)
                rgba = np.asarray(image, dtype=float)
                lum = rgba[..., :3] @ np.array([0.299, 0.587, 0.114])
                opaque = rgba[..., 3] > 128
                level = np.percentile(lum[opaque], 85) if opaque.any() else 255
                grey = np.clip(lum / max(level, 1) * 255, 0, 255)
                out = np.dstack([grey, grey, grey, rgba[..., 3]]).astype(np.uint8)
                textures[key] = writer.texture(png(Image.fromarray(out, 'RGBA')), f'{style}-{len(textures)}')
            back = 'HairBack' in info['name']
            J['materials'].append({'name': f'Hair_{style}', 'alphaMode': 'MASK', 'alphaCutoff': 0.5,
                                   'doubleSided': not back,
                                   'pbrMetallicRoughness': {'baseColorTexture': {'index': textures[key]},
                                                            'metallicFactor': 0, 'roughnessFactor': 1}})
            primitives.append({'attributes': {
                'POSITION': writer.accessor(p.astype(np.float32), 34962, minmax=True),
                'NORMAL': writer.accessor(n.astype(np.float32), 34962),
                'TEXCOORD_0': writer.accessor(uv.astype(np.float32), 34962),
                '_TIP': writer.accessor(tip, 34962)},
                'indices': writer.accessor(t.astype(np.uint32).ravel(), 34963),
                'material': len(J['materials']) - 1})
        J['meshes'].append({'name': f'hair_{style}', 'primitives': primitives})
        J['nodes'].append({'name': f'hair_{style}', 'mesh': len(J['meshes']) - 1})
        roots.append(len(J['nodes']) - 1)
        print('hair', style, sum(J['accessors'][pr['attributes']['POSITION']]['count'] for pr in primitives), 'vertices')
    J['nodes'].append({'name': 'hair', 'children': roots, 'extras': {'faceWidth': float(fit['faceWidth'])}})
    J['scenes'] = [{'nodes': [len(J['nodes']) - 1]}]
    J['scene'] = 0
    path = os.path.join(out_dir, 'hair.glb')
    writer.save(path)
    print('wrote', path, f'{os.path.getsize(path) / 1e6:.1f} MB')


fits = {key: build_body(key, spec) for key, spec in BODIES.items()}
build_hair(fits['pilot'])
