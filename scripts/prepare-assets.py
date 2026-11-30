"""Build Bedlock's runtime GLBs from the free archives listed in ASSETS.md."""
import argparse
import io
import json
from pathlib import Path, PurePosixPath
import struct
from zipfile import ZipFile

import numpy as np
from PIL import Image, ImageFilter

QUAT = (0, 0, 0, 1)
LOCOMOTION = ('Idle_Loop', 'Jog_Fwd_Loop', 'Jump_Start', 'Jump_Loop', 'Jump_Land', 'Death01', 'Hit_Chest', 'Sword_Attack')
COMBAT = ('NinjaJump_Idle_Loop', 'Sword_Dash', 'Sword_Regular_A')


def glb(data):
    length = struct.unpack_from('<I', data, 12)[0]
    return json.loads(data[20:20 + length]), data[28 + length:]


def quat_mul(a, b):
    x, y, z, w = a
    i, j, k, r = b
    return (w*i + x*r + y*k - z*j, w*j + y*r + z*i - x*k,
            w*k + z*r + x*j - y*i, w*r - x*i - y*j - z*k)


def view_data(doc, binary, index):
    view = doc['bufferViews'][index]
    start = view.get('byteOffset', 0)
    return binary[start:start + view['byteLength']]


def read_floats(doc, binary, index):
    accessor = doc['accessors'][index]
    width = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[accessor['type']]
    start = accessor.get('byteOffset', 0)
    raw = view_data(doc, binary, accessor['bufferView'])
    return list(struct.iter_unpack('<' + 'f' * width, raw[start:start + width * 4 * accessor['count']]))


def pad(data, fill=b'\0'):
    return data + fill * (-len(data) % 4)


def append_view(doc, binary, data):
    index = len(doc['bufferViews'])
    doc['bufferViews'].append({'buffer': 0, 'byteOffset': len(binary), 'byteLength': len(data)})
    binary.extend(pad(data))
    return index


def append_floats(doc, binary, values, kind):
    raw = b''.join(struct.pack('<' + 'f' * len(value), *value) for value in values)
    index = len(doc['accessors'])
    width = len(values[0])
    doc['accessors'].append({
        'bufferView': append_view(doc, binary, raw), 'componentType': 5126, 'count': len(values), 'type': kind,
        'min': [min(v[i] for v in values) for i in range(width)],
        'max': [max(v[i] for v in values) for i in range(width)],
    })
    return index


def emit(path, doc, binary):
    doc['buffers'] = [{'byteLength': len(binary)}]
    header = pad(json.dumps(doc, separators=(',', ':')).encode(), b' ')
    path.write_bytes(struct.pack('<4sII', b'glTF', 2, 28 + len(header) + len(binary))
                     + struct.pack('<I4s', len(header), b'JSON') + header
                     + struct.pack('<I4s', len(binary), b'BIN\0') + binary)


def paint_flight_suit(image, doc, binary):
    # Preserve facial detail from the source atlas and lay a flight suit over the body UV islands.
    primitive = next(node['mesh'] for node in doc['nodes'] if node['name'] == 'Superhero_Female')
    primitive = doc['meshes'][primitive]['primitives'][0]
    attributes = primitive['attributes']
    positions = np.array(read_floats(doc, binary, attributes['POSITION']))
    uvs = np.array(read_floats(doc, binary, attributes['TEXCOORD_0'])) * (image.width - 1, image.height - 1)
    accessor = doc['accessors'][primitive['indices']]
    raw = view_data(doc, binary, accessor['bufferView'])
    indices = np.frombuffer(raw, dtype={5123: '<u2', 5125: '<u4'}[accessor['componentType']],
                            count=accessor['count'], offset=accessor.get('byteOffset', 0))
    base = np.array(image)
    suit = base.copy()
    coverage = np.zeros(base.shape[:2], dtype=np.uint8)
    for triangle in indices.reshape(-1, 3):
        uv = uvs[triangle]
        lower = np.maximum(0, np.floor(uv.min(axis=0)).astype(int))
        upper = np.minimum((image.width - 1, image.height - 1), np.ceil(uv.max(axis=0)).astype(int))
        yy, xx = np.mgrid[lower[1]:upper[1] + 1, lower[0]:upper[0] + 1]
        (u0, v0), (u1, v1), (u2, v2) = uv
        area = (v1 - v2) * (u0 - u2) + (u2 - u1) * (v0 - v2)
        if abs(area) < 0.001:
            continue
        a = ((v1 - v2) * (xx - u2) + (u2 - u1) * (yy - v2)) / area
        b = ((v2 - v0) * (xx - u2) + (u0 - u2) * (yy - v2)) / area
        c = 1 - a - b
        inside = (a >= -1e-5) & (b >= -1e-5) & (c >= -1e-5)
        if not inside.any():
            continue
        pos = np.stack([a[inside], b[inside], c[inside]], axis=1) @ positions[triangle]
        x, y, z = np.abs(pos[:, 0]), pos[:, 1], pos[:, 2]
        px, py = xx[inside], yy[inside]
        color = np.tile((63, 79, 98), (len(px), 1))
        color[(y < 0.27) | (x > 0.67) | ((y > 0.78) & (y < 0.88))] = (39, 50, 64)
        color[(y > 1.21) & (y < 1.48) & (x < 0.30)] = (177, 182, 184)
        color[(y > 0.29) & (y < 0.45) & (z > 0.035)] = (146, 155, 164)
        accent = ((x > 0.285) & (x < 0.395) & (y > 1.34)) | ((y > 0.17) & (y < 0.253))
        accent |= (y > 1.20) & (y < 1.37) & (np.abs(z) > 0.085) & (x < 0.11)
        color[accent] = (37, 176, 201)
        source = base[py, px, :3]
        detail = 0.82 + source.mean(axis=1) / 850
        color = np.clip(color * detail[:, None], 0, 255).astype(np.uint8)
        collar = np.clip((1.52 - y) / 0.027, 0, 1)
        suit[py, px, :3] = (source * (1 - collar[:, None]) + color * collar[:, None]).astype(np.uint8)
        coverage[py, px] = 255

    # Pad UV edges to avoid skin-colored seams when the renderer samples smaller mip levels.
    for _ in range(5):
        expanded = np.asarray(Image.fromarray(coverage).filter(ImageFilter.MaxFilter(3)))
        missing = (expanded > 0) & (coverage == 0)
        for axis in (0, 1):
            for offset in (-1, 1):
                adjacent = np.roll(coverage, offset, axis=axis)
                fill = missing & (adjacent > 0)
                suit[fill] = np.roll(suit, offset, axis=axis)[fill]
                missing &= ~fill
        coverage = expanded.copy()
        coverage[missing] = 0
    return Image.fromarray(suit)


def archive_model(archive, leaf, texture_size=512):
    filename = next(name for name in archive.namelist() if name.endswith('/' + leaf + '.gltf'))
    folder = PurePosixPath(filename).parent
    doc = json.loads(archive.read(filename))
    binary = bytearray(pad(archive.read(str(folder / doc['buffers'][0]['uri']))))
    # Keep the artist's color atlases. The runtime toon material supplies surface response.
    used_textures = {}
    for material in doc.get('materials', []):
        for key in ('normalTexture', 'occlusionTexture', 'emissiveTexture'):
            material.pop(key, None)
        pbr = material.get('pbrMetallicRoughness', {})
        pbr.pop('metallicRoughnessTexture', None)
        color = pbr.get('baseColorTexture')
        if color:
            source = doc['textures'][color['index']]['source']
            color['index'] = used_textures.setdefault(source, len(used_textures))
    images = []
    for source in used_textures:
        original = doc['images'][source]
        uri = str(folder / original['uri'])
        if uri not in archive.namelist():
            uri = next(name for name in archive.namelist() if '/Textures/' in name and name.endswith('/' + original['uri']))
        img = Image.open(io.BytesIO(archive.read(uri))).convert('RGBA')
        img.thumbnail((texture_size, texture_size), Image.Resampling.LANCZOS)
        if leaf == 'Superhero_Female_FullBody' and 'Female_Dark_BaseColor' in original['uri']:
            img = paint_flight_suit(img, doc, binary)
        if leaf == 'Hair_SimpleParted' and img.mode == 'RGBA':
            rgb = img.convert('RGB').point(lambda pixel: min(255, int(pixel * 0.36)))
            rgb.putalpha(img.getchannel('A'))
            img = rgb
        out = io.BytesIO()
        alpha = img.getextrema()[3][0] < 255
        if alpha:
            img.save(out, 'PNG', optimize=True)
        else:
            img.convert('RGB').save(out, 'JPEG', quality=87, optimize=True)
        images.append({'bufferView': append_view(doc, binary, out.getvalue()),
                       'mimeType': 'image/png' if alpha else 'image/jpeg'})
    if images:
        doc['images'] = images
        doc['textures'] = [{'source': index} for index in range(len(images))]
    return doc, binary


def transplant(doc, binary, source, source_binary, clips):
    targets = {node['name']: (index, node) for index, node in enumerate(doc['nodes'])}
    for motion in source['animations']:
        if motion['name'] not in clips:
            continue
        channels, samplers = [], []
        for channel in motion['channels']:
            node = source['nodes'][channel['target']['node']]
            name = node['name']
            kind = channel['target']['path']
            if name == 'root' or (kind != 'rotation' and (name, kind) != ('pelvis', 'translation')):
                continue
            target_id, target = targets[name]
            sample = motion['samplers'][channel['sampler']]
            times = read_floats(source, source_binary, sample['input'])
            values = read_floats(source, source_binary, sample['output'])
            if kind == 'rotation':
                x, y, z, w = node.get('rotation', QUAT)
                delta = quat_mul(target.get('rotation', QUAT), (-x, -y, -z, w))
                values = [quat_mul(delta, value) for value in values]
            else:
                bind = node['translation']
                offset = target['translation']
                values = [(offset[0] + max(-0.14, min(0.14, x - bind[0])),
                           offset[1] + max(-0.18, min(0.18, y - bind[1])),
                           offset[2] + z - bind[2]) for x, y, z in values]
            is_constant = all(max(abs(a - b) for a, b in zip(values[0], value)) < 1e-5 for value in values)
            if is_constant and len(values) > 2:
                values, times = [values[0], values[-1]], [times[0], times[-1]]
            channels.append({'sampler': len(samplers), 'target': {'node': target_id, 'path': kind}})
            samplers.append({'input': append_floats(doc, binary, times, 'SCALAR'),
                             'output': append_floats(doc, binary, values, 'VEC4' if kind == 'rotation' else 'VEC3')})
        doc.setdefault('animations', []).append({'name': motion['name'], 'samplers': samplers, 'channels': channels})


def main(source_dir, output):
    output.mkdir(parents=True, exist_ok=True)
    with ZipFile(source_dir / 'base.zip') as archive:
        pilot, binary = archive_model(archive, 'Superhero_Female_FullBody', 1024)
        emit(output / 'hair.glb', *archive_model(archive, 'Hair_SimpleParted'))
    for name, clips in [('ual', LOCOMOTION), ('ual2', COMBAT)]:
        with ZipFile(source_dir / (name + '.zip')) as archive:
            data = archive.read(next(n for n in archive.namelist() if n.endswith('_Standard.glb')))
        transplant(pilot, binary, *glb(data), clips)
    emit(output / 'pilot.glb', pilot, binary)

    for name, models in {
        'sci': {'drone': 'Enemy_EyeDrone', 'rifle': 'Gun_Rifle', 'precision': 'Gun_Sniper',
                'capsule': 'Prop_Barrel2_Closed', 'health': 'Prop_HealthPack', 'credits': 'Prop_KeyCard'},
        'env': {'support': 'Column_MetalSupport'},
    }.items():
        with ZipFile(source_dir / (name + '.zip')) as archive:
            for key, model in models.items():
                emit(output / (key + '.glb'), *archive_model(archive, model))

    for name in ('katana', 'shotgun', 'smg', 'launcher'):
        (output / (name + '.glb')).write_bytes((source_dir / (name + '-source.glb')).read_bytes())
    (output / 'mech-george.glb').write_bytes((source_dir / 'mech-mirror.glb').read_bytes())

    audio_dir = output.parent / 'sfx'
    audio_dir.mkdir(exist_ok=True)
    with ZipFile(source_dir / 'audio.zip') as archive:
        for cue, filename in {
            'rifle': 'laserSmall_001', 'smg': 'laserRetro_001', 'shotgun': 'laserLarge_002', 'precision': 'laserLarge_003',
            'launcher': 'laserRetro_004', 'reload': 'impactMetal_003', 'footstep': 'impactMetal_001',
            'land': 'impactMetal_004', 'boost': 'thrusterFire_001', 'boost-loop': 'spaceEngineSmall_001',
            'sword': 'thrusterFire_003', 'impact': 'explosionCrunch_001', 'pickup': 'computerNoise_001',
            'supply': 'doorOpen_002', 'bounty': 'computerNoise_003', 'selection': 'forceField_004',
        }.items():
            (audio_dir / (cue + '.ogg')).write_bytes(archive.read('Audio/' + filename + '.ogg'))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archives', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    main(args.archives, args.output)
