"""Build public/models/pilot-b.glb, the second pilot base body.

Source: Quaternius Universal Base Characters [Standard] (CC0),
Base Characters/Godot - UE/Superhero_Male_FullBody.gltf.

    blender -b -P scripts/characters/build-pilot-b.py -- "<path to Universal Base Characters[Standard]>" public/models/pilot-b.glb

The body keeps the shared Universal Base Characters skeleton, so the pilot
clips in pilot.glb drive it by bone name. Meshes are renamed to match
pilot.glb (Eyebrows, Eyes, body) and textures are downsized for toon shading.
"""
import os
import sys

import bpy

args = sys.argv[sys.argv.index('--') + 1:]
pack, output = args[0], os.path.abspath(args[1])
source = os.path.join(pack, 'Base Characters', 'Godot - UE', 'Superhero_Male_FullBody.gltf')

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=source)

renames = {'Face': 'Eyebrows', 'Face.001': 'Eyes', 'Sphere.005_Retopology.004': 'Superhero_Male'}
for obj in list(bpy.data.objects):
    if obj.type == 'MESH':
        mesh_name = obj.data.name
        if mesh_name in renames:
            obj.name = obj.data.name = renames[mesh_name]

# Toon shading reads only base colour. The source routes it through a vertex
# colour mix the exporter can't express, so wire the colour image straight into
# the shader, drop normal and roughness maps and shrink what's left.
sizes = {'MI_Superhero_Male': 512, 'MI_Eyes': 128, 'MI_Hair_1': 256}
for material in bpy.data.materials:
    if not material.use_nodes:
        continue
    tree = material.node_tree
    shader = next(node for node in tree.nodes if node.type == 'BSDF_PRINCIPLED')
    colour = None
    for node in list(tree.nodes):
        if node.type == 'TEX_IMAGE' and node.image and any(
                link.to_node.type == 'MIX' for socket in node.outputs for link in socket.links):
            colour = node
    for node in list(tree.nodes):
        if node not in (shader, colour) and node.type != 'OUTPUT_MATERIAL':
            tree.nodes.remove(node)
    tree.links.new(colour.outputs['Color'], shader.inputs['Base Color'])
    shader.inputs['Metallic'].default_value = 0
    shader.inputs['Roughness'].default_value = 0.8
    size = sizes.get(material.name, 256)
    colour.image.scale(size, size)

bpy.ops.export_scene.gltf(
    filepath=output, export_format='GLB', export_animations=False, export_image_format='JPEG',
    export_jpeg_quality=88, export_texcoords=True, export_normals=True, export_skins=True,
    export_morph=False, export_extras=False, export_yup=True,
)
print('wrote', output)
