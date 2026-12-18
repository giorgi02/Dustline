"""Pack the selected C2 model and both Meshy motion clips with Blender 5.3."""
from pathlib import Path
import traceback
import bpy

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / 'art'
SRC = ART / 'meshy' / 'characters'
LOG = ART / 'character.log'


def pack():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 30
    for clip in ('rig', 'walking', 'running'):
        bpy.ops.import_scene.gltf(filepath=str(SRC / f'C2-{clip}.glb'))
        imported = list(bpy.context.selected_objects)
        arm, = (obj for obj in imported if obj.type == 'ARMATURE')
        if clip == 'rig':
            rig = arm
            rig.name = 'Breacher'
            rig.animation_data_create()
            continue
        action = arm.animation_data.action
        if not action:
            action = arm.animation_data.nla_tracks[0].strips[0].action
        action.name = clip.capitalize()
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
        filepath=str(ROOT / 'client/src/breacher.glb'), export_format='GLB',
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
    bpy.ops.wm.save_as_mainfile(filepath=str(ART / 'C2.blend'), compress=True)
    LOG.write_text('C2 complete')


try:
    pack()
except Exception:
    LOG.write_text(traceback.format_exc())
    raise

