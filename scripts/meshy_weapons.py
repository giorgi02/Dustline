"""Fit the selected Meshy assets to Dustline's existing first-person animations.
Run in Blender 5.3 with --background --factory-startup --python-exit-code 1.
Append -- --service for the Breacher's M4, M9 and bayonet. They go to a GLB of their own.
"""
import sys
import traceback
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import blender_weapons as rig

DESERT = '--desert' in sys.argv
SERVICE = '--service' in sys.argv
COLLECTION = 'Desert' if DESERT else 'Service' if SERVICE else 'Walnut'


def cut(obj, name, point, normal, limit=None, start=-1, weld=False):
    """Split off a moving part in source space. Cap both sides of the cut."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    point, normal = Vector(point), Vector(normal)
    # On the rifle, the grip and stock also intersect the horizontal plane.
    # Restrict the cut to the magazine, which has clearance on both sides.
    # A slanted plane also needs a start, or it would take the barrel along.
    def within(x):
        return start < x and (limit is None or x < limit)
    def inside(v):
        return within(v.co.x)

    geom = [v for v in bm.verts if inside(v)]
    geom.extend(e for e in bm.edges if any(inside(v) for v in e.verts))
    geom.extend(f for f in bm.faces if any(inside(v) for v in f.verts))
    result = bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-6, plane_co=point, plane_no=normal)
    seam = [e for e in result['geom_cut'] if isinstance(e, bmesh.types.BMEdge)]
    assert seam, name
    # Write separate meshes with common origins, preserving the UV atlas.
    part = obj.copy()
    part.data = obj.data.copy()
    part.name = part.data.name = name
    bpy.context.scene.collection.objects.link(part)
    for target, moving in [(obj, False), (part, True)]:
        work = bm.copy()
        remove = []
        for f in work.faces:
            center = f.calc_center_median()
            detach = (center - point).dot(normal) > 0 and within(center.x)
            if moving != detach:
                remove.append(f)
        bmesh.ops.delete(work, geom=remove, context='FACES')
        def seams():
            return [e for e in work.edges if e.is_boundary and
                    all(abs((v.co-point).dot(normal)) < 2e-6 and inside(v) for v in e.verts)]
        rim = seams()
        if weld:
            # Texture seams split the outline into open strips, which cannot be capped.
            verts = list({v for e in rim for v in e.verts})
            bmesh.ops.remove_doubles(work, verts=verts, dist=1e-5)
            rim = seams()
        if rim:
            uv = work.loops.layers.uv.active
            sample = rim[0].link_loops[0][uv].uv.copy()
            for face in bmesh.ops.holes_fill(work, edges=rim)['faces']:
                face.smooth = False
                for loop in face.loops:
                    loop[uv].uv = sample
        assert len(work.faces) > 0, name
        work.normal_update()
        work.to_mesh(target.data)
        work.free()
    bm.free()
    return part


def load(code, name, grip, scale, width):
    bpy.ops.import_scene.gltf(filepath=str(rig.ART/'meshy'/(code+'.glb')))
    obj, = [o for o in bpy.context.selected_objects if o.type == 'MESH']
    obj.name = obj.data.name = name
    material = obj.data.materials[0]
    material.name = f'{code} {COLLECTION}'
    image = next(n.image for n in material.node_tree.nodes if n.type == 'TEX_IMAGE')
    image.name = code + ' Base Color'
    rig.log(f'{code}: {len(obj.data.polygons)} triangles, texture {tuple(image.size)}')
    pieces = [obj]
    # Blender imports the reference in the XZ plane, muzzle or blade toward -X.
    if code == 'A1':
        pieces.append(cut(obj, 'AR30_Mag', (0,0,-.034), (0,0,-1), .080))
    if code == 'P1':
        pieces.append(cut(obj, 'K12_Slide', (0,0,.175), (0,0,1)))
        pieces.append(cut(obj, 'K12_Mag', (.300,0,-.261), (.09,0,-1)))
    if code == 'A3':
        pieces.append(cut(obj, 'AR30_Mag', (0,0,.007), (0,0,-1), .126))
    if code == 'P3':
        pieces.append(cut(obj, 'K12_Slide', (0,0,.174), (0,0,1)))
        pieces.append(cut(obj, 'K12_Mag', (.335,0,-.240), (.115,0,-1)))
    if code == 'A6':
        pieces.append(cut(obj, 'AR30_Mag', (.0285,0,-.0163), (-.245,0,-.97), .100, -.100, weld=True))
    if code == 'P6':
        pieces.append(cut(obj, 'K12_Slide', (0,0,.1695), (0,0,1)))
        pieces.append(cut(obj, 'K12_Mag', (.310,0,-.2575), (-.057,0,-1), .403))
    align = Matrix(((0,width,0),(-scale,0,0),(0,0,scale))).to_4x4()
    align @= Matrix.Translation(-Vector(grip))
    for p in pieces:
        p.data.transform(align)
        p.data.update()
        p.matrix_world = Matrix.Identity(4)
    return pieces


def main():
    rig.setup()
    for i in range(2):
        rig.gloves(i, desert=True)
    rig.knife_glove()
    bpy.context.view_layer.update()
    groups = list(bpy.context.scene.collection.children)
    palette = rig.material('Gloves', 'ffffff', 0)
    graph = bpy.context.evaluated_depsgraph_get()
    hands = [rig.bake(g,graph,palette) for g in groups]
    for g in groups:
        for obj in list(g.objects):
            bpy.data.objects.remove(obj,do_unlink=True)
        bpy.data.collections.remove(g)
    sets = [
        load('A6','AR30',(.178,-.003,.055),.95,.95),
        load('P6','K12',(.281,0,.157),.34,.366),
        load('K6','Talon',(.26,0,-.004),.38,.40),
    ] if SERVICE else [
        load('A3','AR30',(.212,-.009,.078),1.015,1.78),
        load('P3','K12',(.277,0,.157),.34,.366),
        load('K3','Talon',(.26,.001,.013),.38,.67),
    ] if not DESERT else [
        load('A1','AR30',(.166,-.004,.076),1.055,1.23),
        load('P1','K12',(.270,0,.158),.332,.387),
        load('K1','Talon',(.206,0,.008),.38,.435),
    ]
    arm = hands.pop()
    sets[2].append(arm)
    bpy.ops.object.select_all(action='DESELECT')
    for hand, pieces in zip(hands, sets):
        # Both sets are held by the hands in armory.glb.
        for obj in [p for p in pieces if p != arm] if SERVICE else [hand, *pieces]:
            obj.select_set(True)
    dest = rig.ROOT/'client/src'/('service.glb' if SERVICE else 'armory.glb')
    result = bpy.ops.export_scene.gltf(filepath=str(dest), export_format='GLB',
        use_selection=True, export_yup=True, export_animations=False, export_vertex_color='ACTIVE',
        export_image_format='JPEG', export_jpeg_quality=92, export_cameras=False)
    assert 'FINISHED' in result
    # Give the editable scene a clear side view without baking display offsets into GLB.
    for hand, pieces, offset in zip(hands, sets, [(0,-.17,.31),(0,-.09,-.045),(0,-.11,-.34)]):
        for obj in [hand, *pieces]:
            obj.location = offset
    for obj in [*hands, arm]:
        obj.hide_set(True)
        obj.hide_render = True
    for area in bpy.context.screen.areas:
        if area.type == 'VIEW_3D':
            view = area.spaces.active
            view.region_3d.view_location = (0,0,0)
            view.region_3d.view_distance = 1.5
            view.region_3d.view_rotation = Vector((1,.2,-.17)).to_track_quat('-Z','Y')
            view.region_3d.view_perspective = 'ORTHO'
            view.shading.color_type = 'TEXTURE'
            view.overlay.show_overlays = False
    bpy.ops.file.pack_all()
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(rig.ART/f'Dustline-{COLLECTION}.blend'),compress=True)
    rig.log('Export complete')


try:
    main()
except Exception:
    rig.log(traceback.format_exc())
    raise

