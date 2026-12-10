"""Minimal glTF 2.0 (GLB) reading and writing for the character build scripts.

Plain numpy, no Blender: the anime pilot build needs exact control over joint
orientations and inverse bind matrices, which a round trip through an
importer's bone heuristics would not preserve.
"""
import json
import struct

import numpy as np

COMPONENT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
CODE = {np.dtype(v): k for k, v in COMPONENT.items()}
WIDTH = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}
TYPE = {v: k for k, v in WIDTH.items()}


class Gltf:
    def __init__(self, path):
        data = open(path, 'rb').read()
        length = struct.unpack('<I', data[12:16])[0]
        self.json = json.loads(data[20:20 + length])
        offset = 20 + length
        size = struct.unpack('<I', data[offset:offset + 4])[0]
        self.bin = data[offset + 8:offset + 8 + size]
        self.nodes = self.json['nodes']
        self.names = [node.get('name') for node in self.nodes]
        self.parent = {}
        for index, node in enumerate(self.nodes):
            for child in node.get('children', []):
                self.parent[child] = index

    def node(self, name):
        return self.names.index(name)

    def accessor(self, index):
        info = self.json['accessors'][index]
        view = self.json['bufferViews'][info['bufferView']]
        dtype = np.dtype(COMPONENT[info['componentType']])
        width = WIDTH[info['type']]
        start = view.get('byteOffset', 0) + info.get('byteOffset', 0)
        stride = view.get('byteStride') or dtype.itemsize * width
        count = info['count']
        raw = np.frombuffer(self.bin, dtype=np.uint8, count=stride * (count - 1) + dtype.itemsize * width, offset=start)
        rows = np.lib.stride_tricks.as_strided(raw, shape=(count, dtype.itemsize * width), strides=(stride, 1))
        values = np.ascontiguousarray(rows).view(dtype).reshape(count, width)
        if info.get('normalized'):
            values = values.astype(np.float32) / np.iinfo(dtype).max
        return values.copy()

    def image(self, index):
        view = self.json['bufferViews'][self.json['images'][index]['bufferView']]
        start = view.get('byteOffset', 0)
        return self.bin[start:start + view['byteLength']]

    def texture_image(self, material_index):
        material = self.json['materials'][material_index]
        texture = material['pbrMetallicRoughness']['baseColorTexture']['index']
        return self.image(self.json['textures'][texture]['source'])

    def local(self, index):
        return trs_matrix(self.nodes[index])

    def world(self, index):
        matrix = self.local(index)
        while index in self.parent:
            index = self.parent[index]
            matrix = self.local(index) @ matrix
        return matrix


def quat_matrix(q):
    x, y, z, w = q
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])


def matrix_quat(m):
    trace = np.trace(m)
    if trace > 0:
        s = np.sqrt(trace + 1) * 2
        q = [(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, 0.25 * s]
    elif m[0, 0] > m[1, 1] and m[0, 0] > m[2, 2]:
        s = np.sqrt(1 + m[0, 0] - m[1, 1] - m[2, 2]) * 2
        q = [0.25 * s, (m[0, 1] + m[1, 0]) / s, (m[0, 2] + m[2, 0]) / s, (m[2, 1] - m[1, 2]) / s]
    elif m[1, 1] > m[2, 2]:
        s = np.sqrt(1 + m[1, 1] - m[0, 0] - m[2, 2]) * 2
        q = [(m[0, 1] + m[1, 0]) / s, 0.25 * s, (m[1, 2] + m[2, 1]) / s, (m[0, 2] - m[2, 0]) / s]
    else:
        s = np.sqrt(1 + m[2, 2] - m[0, 0] - m[1, 1]) * 2
        q = [(m[0, 2] + m[2, 0]) / s, (m[1, 2] + m[2, 1]) / s, 0.25 * s, (m[1, 0] - m[0, 1]) / s]
    q = np.array(q)
    return q / np.linalg.norm(q)


def trs_matrix(node):
    if 'matrix' in node:
        return np.array(node['matrix'], dtype=float).reshape(4, 4).T
    matrix = np.eye(4)
    matrix[:3, :3] = quat_matrix(node.get('rotation', [0, 0, 0, 1])) @ np.diag(node.get('scale', [1, 1, 1]))
    matrix[:3, 3] = node.get('translation', [0, 0, 0])
    return matrix


def arc(a, b):
    """Smallest rotation matrix taking unit vector a onto unit vector b."""
    a = a / np.linalg.norm(a)
    b = b / np.linalg.norm(b)
    axis = np.cross(a, b)
    s = np.linalg.norm(axis)
    c = float(np.dot(a, b))
    if s < 1e-8:
        return np.eye(3) if c > 0 else -np.eye(3)
    k = axis / s
    K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    angle = np.arctan2(s, c)
    return np.eye(3) + np.sin(angle) * K + (1 - np.cos(angle)) * K @ K


class Writer:
    """Accumulates a GLB: buffer views, accessors, images and JSON."""

    def __init__(self):
        self.json = {'asset': {'version': '2.0', 'generator': 'bedlock character build'}, 'buffers': [],
                     'bufferViews': [], 'accessors': [], 'nodes': [], 'meshes': [], 'materials': [],
                     'textures': [], 'images': [], 'samplers': [{'magFilter': 9729, 'minFilter': 9987}]}
        self.chunks = []
        self.length = 0

    def view(self, data, target=None):
        padding = (-self.length) % 4
        if padding:
            self.chunks.append(b'\0' * padding)
            self.length += padding
        view = {'buffer': 0, 'byteOffset': self.length, 'byteLength': len(data)}
        if target:
            view['target'] = target
        self.chunks.append(data)
        self.length += len(data)
        self.json['bufferViews'].append(view)
        return len(self.json['bufferViews']) - 1

    def accessor(self, values, target=None, minmax=False, normalized=False):
        values = np.ascontiguousarray(values)
        width = 1 if values.ndim == 1 else values.shape[1]
        info = {'bufferView': self.view(values.tobytes(), target), 'componentType': CODE[values.dtype],
                'count': len(values), 'type': TYPE[width]}
        if normalized:
            info['normalized'] = True
        if minmax:
            flat = values.reshape(len(values), width)
            info['min'] = flat.min(0).tolist()
            info['max'] = flat.max(0).tolist()
        self.json['accessors'].append(info)
        return len(self.json['accessors']) - 1

    def texture(self, png_bytes, name):
        view = self.view(png_bytes)
        self.json['images'].append({'bufferView': view, 'mimeType': 'image/png', 'name': name})
        self.json['textures'].append({'sampler': 0, 'source': len(self.json['images']) - 1})
        return len(self.json['textures']) - 1

    def save(self, path):
        for key in ['textures', 'images', 'materials', 'meshes']:
            if not self.json[key]:
                del self.json[key]
        if 'textures' not in self.json:
            del self.json['samplers']
        binary = b''.join(self.chunks)
        binary += b'\0' * ((-len(binary)) % 4)
        self.json['buffers'] = [{'byteLength': len(binary)}]
        text = json.dumps(self.json, separators=(',', ':')).encode()
        text += b' ' * ((-len(text)) % 4)
        total = 12 + 8 + len(text) + 8 + len(binary)
        with open(path, 'wb') as out:
            out.write(struct.pack('<III', 0x46546C67, 2, total))
            out.write(struct.pack('<II', len(text), 0x4E4F534A) + text)
            out.write(struct.pack('<II', len(binary), 0x004E4942) + binary)
