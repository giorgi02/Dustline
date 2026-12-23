"""Pack a rigged Meshy character and both motion clips with Blender 5.3.
Pass the code after --, for example `-- C4`. The default is C2.
"""
from pathlib import Path
import sys
import traceback
import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / 'art'
SRC = ART / 'meshy' / 'characters'
LOG = ART / 'character.log'
NAMES = {'C2': 'Breacher', 'C4': 'Nomad'}
CODE = (sys.argv[sys.argv.index('--') + 1:] or ['C2'])[0] if '--' in sys.argv else 'C2'
NAME = NAMES[CODE]


def merge(body, source, target):
    """Move the weights of one vertex group into another."""
    old = body.vertex_groups.get(source)
    if not old:
        return
    new = body.vertex_groups.get(target) or body.vertex_groups.new(name=target)
    for v in body.data.vertices:
        for g in v.groups:
            if g.group == old.index:
                new.add([v.index], g.weight, 'ADD')
                break
    body.vertex_groups.remove(old)


def conform(rig, body):
    """Give a rig with unnamed fingers and an A pose the layout of C2.

    The game expects Mixamo finger names below each hand and a bind pose with
    horizontal arms, palms down. Some Meshy rigs hang the fingers on an unnamed
    palm next to the hand and add unnamed twist bones to the forearm.
    """
    prefix = 'mixamorig:'
    if prefix + 'LeftHandIndex1' in rig.data.bones:
        return False
    for side in ('Left', 'Right'):
        hand, fore = prefix + side + 'Hand', prefix + side + 'ForeArm'
        extra = [b for b in rig.data.bones[fore].children if b.name != hand]
        palm, = (b for b in extra if len(b.children) == 5)
        chains = [[root, *root.children_recursive] for root in palm.children]
        thumb, = (c for c in chains if len(c) == 3)
        # Blender's +Y is the character's back. The little finger is rearmost.
        others = sorted((c for c in chains if c is not thumb), key=lambda c: -c[0].head_local.y)
        names = {}
        for finger, chain in zip(('Pinky', 'Ring', 'Middle', 'Index', 'Thumb'), [*others, thumb]):
            for j, b in enumerate(chain, 1):
                names[b.name] = f'{hand}{finger}{j}'
        twist = [n.name for b in extra if b != palm for n in (b, *b.children_recursive)]
        roots = [c[0].name for c in chains]
        merge(body, palm.name, hand)
        for name in twist:
            merge(body, name, fore)
        drop = [palm.name, *twist]
        bpy.context.view_layer.objects.active = rig
        bpy.ops.object.mode_set(mode='EDIT')
        edit = rig.data.edit_bones
        for name in roots:
            edit[name].use_connect = False
            edit[name].parent = edit[hand]
        for name in drop:
            edit.remove(edit[name])
        bpy.ops.object.mode_set(mode='OBJECT')
        # Renaming a bone also renames its vertex group.
        for old, new in names.items():
            rig.data.bones[old].name = new
    bpy.ops.object.mode_set(mode='POSE')
    for side, s in (('Left', 1), ('Right', -1)):
        chain = [prefix + side + n for n in ('Arm', 'ForeArm', 'Hand', 'HandMiddle1')]
        # Directions of the C2 arm in its bind pose.
        for name, tip, aim in zip(chain, chain[1:],
                                  [(.942, .091, -.329), (.995, -.016, -.094), (.984, -.097, -.134)]):
            bone, end = rig.pose.bones[name], rig.pose.bones[tip]
            turn = (end.head - bone.head).rotation_difference(Vector((s * aim[0], aim[1], aim[2])))
            pivot = Matrix.Translation(bone.head)
            bone.matrix = pivot @ turn.to_matrix().to_4x4() @ pivot.inverted() @ bone.matrix
            bpy.context.view_layer.update()
    # Bake the pose into the mesh, then make it the rest pose.
    bpy.ops.object.mode_set(mode='OBJECT')
    modifier, = (m for m in body.modifiers if m.type == 'ARMATURE')
    bpy.context.view_layer.objects.active = body
    keep = modifier.name
    bpy.ops.object.modifier_apply(modifier=keep)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='POSE')
    bpy.ops.pose.armature_apply(selected=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    modifier = body.modifiers.new(keep, 'ARMATURE')
    modifier.object = rig
    return True


def legs_only(action):
    """Drop arm curves, which refer to the old rest pose. The game only plays the legs."""
    curves = action.layers[0].strips[0].channelbag(action.slots[0]).fcurves
    for curve in list(curves):
        if not any(n in curve.data_path for n in ('Leg"', 'Foot"', 'ToeBase"', 'Hips"')):
            curves.remove(curve)


def pack():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 30
    for clip in ('rig', 'walking', 'running'):
        bpy.ops.import_scene.gltf(filepath=str(SRC / f'{CODE}-{clip}.glb'))
        imported = list(bpy.context.selected_objects)
        arm, = (obj for obj in imported if obj.type == 'ARMATURE')
        if clip == 'rig':
            rig = arm
            rig.name = NAME
            rig.animation_data_create()
            body, = (obj for obj in imported if obj.type == 'MESH' and obj.vertex_groups)
            changed = conform(rig, body)
            continue
        action = arm.animation_data.action
        if not action:
            action = arm.animation_data.nla_tracks[0].strips[0].action
        action.name = clip.capitalize()
        if changed:
            legs_only(action)
        track = rig.animation_data.nla_tracks.new()
        track.name = action.name
        strip = track.strips.new(action.name, 0, action)
        strip.action_slot = action.slots[0]
        track.mute = True
        for obj in imported:
            bpy.data.objects.remove(obj, do_unlink=True)
    bpy.ops.outliner.orphans_purge(do_recursive=True)
    bpy.context.view_layer.update()
    result = bpy.ops.export_scene.gltf(
        filepath=str(ROOT / f'client/src/{NAME.lower()}.glb'), export_format='GLB',
        export_yup=True, export_animation_mode='NLA_TRACKS', export_animations=True,
        export_image_format='JPEG', export_jpeg_quality=92,
        export_cameras=False, export_anim_slide_to_zero=True)
    assert 'FINISHED' in result
    bpy.ops.file.pack_all()
    bpy.context.preferences.filepaths.save_version = 0
    for area in bpy.context.screen.areas:
        if area.type == 'VIEW_3D':
            view = area.spaces.active
            view.region_3d.view_location = (0,0,.46)
            view.region_3d.view_distance = 1.45
            view.region_3d.view_rotation = (0.707107,0.707107,0,0)
            view.region_3d.view_perspective = 'ORTHO'
            view.shading.color_type = 'TEXTURE'
            view.overlay.show_overlays = False
    bpy.ops.wm.save_as_mainfile(filepath=str(ART / f'{CODE}.blend'), compress=True)
    LOG.write_text(CODE + ' complete')


try:
    pack()
except Exception:
    LOG.write_text(traceback.format_exc())
    raise

