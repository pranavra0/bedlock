"""Build the original north spillgate. Run with blender -b -P scripts/build-sluice-lock.py."""
from math import cos, pi, sin
from pathlib import Path

import bpy
from mathutils import Vector


bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete()


def material(name, rgb):
    paint = bpy.data.materials.new(name)
    paint.diffuse_color = (*rgb, 1)
    paint.roughness = 1
    return paint


stone = material("concrete", (0.48, 0.43, 0.33))
chalk = material("trim", (0.60, 0.54, 0.41))
aggregate = material("facade", (0.28, 0.30, 0.26))
iron = material("recess", (0.065, 0.09, 0.095))
rust = material("hazard", (0.35, 0.148, 0.075))
steel = material("steel", (0.22, 0.30, 0.28))


def prism(name, profile, front, back, paint, bevel=0.16):
    count = len(profile)
    vertices = [(x, depth, z) for depth in (front, back) for x, z in profile]
    faces = [tuple(range(count)), tuple(range(2 * count - 1, count - 1, -1))]
    faces += [(i, count + i, count + (i + 1) % count, (i + 1) % count) for i in range(count)]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(paint)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    if bevel:
        edges = obj.modifiers.new("Cast edges", "BEVEL")
        edges.width = bevel
        edges.segments = 1
        bpy.ops.object.modifier_apply(modifier=edges.name)
    return obj


def slab(name, xmin, xmax, low, high, front, back, paint, bevel=0.1):
    return prism(name, [(xmin, low), (xmax, low), (xmax, high), (xmin, high)], front, back, paint, bevel)


def rod(name, start, end, radius, paint, sides=10):
    start, end = Vector(start), Vector(end)
    axis = end - start
    bpy.ops.mesh.primitive_cylinder_add(vertices=sides, radius=radius, depth=axis.length, location=(start + end) / 2)
    obj = bpy.context.object
    obj.name = name
    obj.rotation_euler = axis.to_track_quat("Z", "Y").to_euler()
    obj.data.materials.append(paint)


# The western spillgate survives. Its wide aperture reads from the dry basin below.
arch = [(x, 22 + 9 * sin(pi * i / 8)) for i, x in enumerate(range(-32, 1, 4))]
prism("Western cast spillgate",
      [(-47, -8), (-32, -8), *arch, (0, -8), (13, -8), (10, 40), (-43, 40)],
      -1, 15, stone, 0.42)
prism("Spillgate arch ring", [*arch, *((x * 1.08 + 1.28, y + 2.0) for x, y in reversed(arch))],
      -1.7, -0.9, chalk)
slab("Control floor", -43, 10, 39, 42, -2.35, 15.6, chalk)
slab("Blind head channel", -43, 10, 36.5, 37.45, -1.16, 0, aggregate, 0.06)
slab("Service throat", -37, 6, 33.4, 34.1, -1.15, 0, iron, 0.05)
for x in (-39.5, -35.9, 4.4, 8.3):
    prism("Raked pier nose", [(x - 2.0, -8), (x + 2.2, -8), (x + 0.86, 35), (x - 0.70, 35)],
          -4.4 if x < -37 else -3.0, 0.0, chalk, 0.24)
    slab("Weep channel", x - 0.19, x + 0.19, 8.5, 31.8, -4.49 if x < -37 else -3.09,
         -3.6 if x < -37 else -2.7, aggregate, 0.035)
for x in (-40, -33, -26, -19, -12, -5, 2):
    slab("Head channel divider", x, x + 0.75, 36.15, 39.0, -1.65, -0.93, chalk)

# A rupture isolates the east abutment. All of the broken edges face the missing span.
prism("Fractured east head", [(7, 28), (17, 28), (19, 30), (26, 29), (32, 32), (27, 34),
      (27.5, 37), (21, 38), (18, 40), (7, 40)], -1, 14, stone, 0.23)
prism("Loose aggregate", [(26, 30), (32.3, 32), (27.1, 34.1), (27.8, 37.1), (21, 38.4),
      (21.2, 37.6), (25.8, 36.6), (25.8, 33.4), (29.9, 32.1)], -1.17, 2.7, aggregate, 0.06)
prism("Disconnected abutment", [(44, -8), (63, -8), (58, 34), (48, 35), (43, 38), (36, 37),
      (38, 34), (36, 31), (42, 30)], -1, 15, stone, 0.36)
prism("East buttress", [(49, -8), (60, -8), (55.5, 30), (52, 30)], -5.8, 1, chalk, 0.24)
for y, z in [(31.5, 0.3), (32.4, 4), (36, 3), (36.8, 8)]:
    rod("Sheared reinforcing bar", (26, z, y), (32.6, z + 0.4, y - 0.65), 0.115, iron, 6)
    rod("Fold in reinforcing bar", (32.6, z + 0.4, y - 0.65), (33.4, z + 0.6, y - 2.25), 0.115, rust, 6)

# Oxide sluice machinery, guide rails, and a skeletal crane break the roof silhouette.
for x, y in [(-41, 46), (5, 50)]:
    prism("Hoist housing", [(x - 2.3, 39), (x + 2.3, 39), (x + 2.3, y - 1.3),
          (x + 1.1, y), (x - 1.52, y), (x - 2.3, y - 1.25)], 2, 10, rust, 0.24)
    slab("Hoist slot", x - 0.52, x + 0.52, 40, y - 1.3, 1.88, 2.2, iron)
for x in (-28, -4):
    rod("Sluice rail", (x, 1.3, -0.7), (x, 1.3, 30), 0.26, steel, 8)
    rod("Lift cable", (x, 1.8, 11), (x, 2, 37), 0.13, iron, 6)
slab("Crane upper chord", -37, 3, 46.5, 47.25, 5.5, 7.3, steel)
slab("Crane lower chord", -37, 3, 43.15, 43.8, 5.5, 7.3, rust)
for x in range(-37, 3, 5):
    rod("Crane web", (x, 6.5, 43.5), (x + 2.5, 6.5, 46.8), 0.20, steel, 6)
    rod("Crane web", (x + 2.5, 6.5, 46.8), (x + 5, 6.5, 43.5), 0.20, steel, 6)

for x in [-45, 46, 61]:
    rod("Outfall conduit", (x, -4, -9), (x, -4, 12), 1.24, steel, 16)
    rod("Conduit socket", (x, -4, 10.8), (x, -4, 12.2), 1.40, rust, 16)
    rod("Conduit throat", (x, -4, 12.2), (x, -4, 12.3), 0.91, iron, 16)

for paint in (stone, chalk, aggregate, iron, rust, steel):
    bpy.ops.object.select_all(action="DESELECT")
    objects = [obj for obj in bpy.context.scene.objects if obj.type == "MESH" and obj.data.materials[0] == paint]
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    bpy.context.object.name = paint.name

out = Path(__file__).resolve().parents[1] / "public" / "environment" / "sluice-lock.glb"
bpy.ops.export_scene.gltf(filepath=str(out), export_format="GLB", export_yup=True)
