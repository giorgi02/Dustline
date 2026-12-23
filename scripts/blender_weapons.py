"""Blender 5.3. Run with --background --factory-startup --python scripts/blender_weapons.py.

The editable scene uses millimetre design coordinates. +Y points along the
weapon, +Z is up. The GLB is in metres with a common origin at the grip.
"""
from pathlib import Path
from math import sin, cos, pi, radians
import traceback

import bpy
import bmesh
from mathutils import Vector, Matrix

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / 'art'
ART.mkdir(exist_ok=True)
LOG = ART / 'export.log'
LOG.write_text('')


def log(message):
    with LOG.open('a') as out:
        print(message, file=out)


def material(name, rgb, metallic=0.3):
    m = bpy.data.materials.new(name)
    c = tuple((int(rgb[i:i+2], 16)/255)**2.2 for i in (0, 2, 4)) + (1,)
    m.diffuse_color = c
    m.use_nodes = True
    shader = m.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = c
    shader.inputs['Roughness'].default_value = .44
    shader.inputs['Metallic'].default_value = metallic
    return m


def piece(name, data, mat, pos, bevel=0, seg=1, rotation=None):
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    obj.location = Vector(pos) * .001
    if rotation is not None:
        obj.rotation_euler = rotation
    data.materials.append(mat)
    if bevel:
        mod = obj.modifiers.new('Machined edge', 'BEVEL')
        mod.width = bevel * .001
        mod.segments = seg
        mod.limit_method = 'ANGLE'
        mod.angle_limit = radians(26)
    return obj


def mesh(name, mat, pos, verts, faces, bevel=0, seg=1, rotation=None):
    data = bpy.data.meshes.new(name)
    data.from_pydata([Vector(v)*.001 for v in verts], [], faces)
    bm = bmesh.new()
    bm.from_mesh(data)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(data)
    bm.free()
    return piece(name, data, mat, pos, bevel, seg, rotation)


def extrude(name, mat, pos, loop, vector, bevel=0, seg=1, rotation=None):
    n = len(loop)
    vertices = [Vector(v) + k * Vector(vector) for k in (-.5, .5) for v in loop]
    faces = [list(range(n)), list(range(n, 2*n))]
    faces += [(i, (i+1) % n, n+(i+1) % n, n+i) for i in range(n)]
    return mesh(name, mat, pos, vertices, faces, bevel, seg, rotation)


def panel(name, mat, x, width, yz, bevel=0, seg=1):
    return extrude(name, mat, (x, 0, 0), [(0, y, z) for y, z in yz], (width, 0, 0), bevel, seg)


def box(name, mat, x, y, z, w, d, h, bevel=0, angle=0, seg=1):
    loop = [(0, a*d*.5, b*h*.5) for a, b in [(-1,-1),(1,-1),(1,1),(-1,1)]]
    return extrude(name, mat, (x,y,z), loop, (w,0,0), bevel, seg, (radians(angle),0,0))


def rod(name, mat, start, end, r, r2=None, n=12, bevel=0):
    start, end = Vector(start), Vector(end)
    direction = end - start
    rotate = direction.to_track_quat('Z', 'Y').to_matrix()
    verts = []
    for z, radius in [(-direction.length/2, r), (direction.length/2, r if r2 is None else r2)]:
        for i in range(n):
            t = 2*pi*(i+.5)/n
            verts.append(rotate @ Vector((cos(t)*radius, sin(t)*radius, z)))
    faces = [list(range(n)), list(range(n, 2*n))]
    faces += [(i, (i+1)%n, n+(i+1)%n, n+i) for i in range(n)]
    return mesh(name, mat, (start+end)/2, verts, faces, bevel)


def tube(mat, a, b, z, radius, **kw):
    return rod('Barrel', mat, (0,a,z), (0,b,z), radius, **kw)


def screw(x, y, z, radius=4):
    side = 1 if x>0 else -1
    rod('Steel pin', steel, (x-side,y,z), (x+side*1.6,y,z), radius, n=10, bevel=.5)
    rod('Hex recess', ink, (x+side*1.58,y,z), (x+side*1.7,y,z), radius*.57, n=6)


def lettering(label, x, y, z, size, mat):
    data = bpy.data.curves.new('Stamp', 'FONT')
    data.body, data.size, data.resolution_u = label, size*.001, 3
    data.space_character = 1.12
    # On the port side the readable horizontal axis runs toward the butt.
    return piece(label, data, mat, (x,y,z), rotation=Matrix(((0,0,-1),(-1,0,0),(0,1,0))).to_euler())


def section(name):
    global collection
    collection = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(collection)


def rifle():
    section('AR30')
    panel('Receiver', gun, 0, 74, [(-31,-18),(-36,29),(-15,50),(213,50),(248,24),
                                (241,-38),(217,-56),(135,-56),(118,-27),(62,-27),(49,-46),(0,-41)], 5, 2)
    panel('Stock', dark, 0, 64, [(-15,28),(-87,34),(-192,18),(-218,6),(-228,-98),
                                (-196,-98),(-150,-58),(-33,-18)], 6, 2)
    box('Butt pad', rubber, 0,-219,-45,70,23,123,7,-5,2)
    box('Cheek rest', gun, 0,-109,26,71,167,35,10,6,2)
    box('Buffer collar', steel, 0,-30,8,79,18,60,6)
    panel('Pistol grip', rubber, 0, 48, [(-2,-20),(56,-28),(13,-183),(-55,-172)], 7, 2)
    for k in range(6):
        box('Grip rib', dark, 0,-5-k*4,-86-k*14,50,63,6,2,9)
    panel('Trigger guard', dark, 0, 18, [(23,-69),(106,-69),(120,-33),(136,-33),(116,-83),(27,-83)],3)
    panel('Trigger', steel, 0, 10, [(67,-23),(79,-24),(68,-54),(76,-65),(59,-57)],2)
    box('Upper rail', ink, 0,232,51,47,500,11,3)
    for i in range(32):
        box('Rail tooth', gun, 0,-7+i*15.4,60,52,10,10,1.6)
    # Housed reflex sight, open centre and two independent adjustment drums.
    box('Optic clamp', dark, 0,102,71,89,115,20,4)
    box('Optic base', steel, 0,105,85,77,99,16,3)
    for s in [-1,1]:
        box('Sight upright', dark, s*37,114,115,12,45,59,4,0,2)
        rod('Hood shoulder', dark,(s*37,114,139),(s*26,114,153),8,n=8)
        box('Hood chamfer', dark,s*32,114,146,14,45,19,3).rotation_euler.y=radians(-s*37)
        box('Glass edge', teal,s*30,100,117,2,2,43,.6)
        rod('Focus dial', gun,(s*36,112,102),(s*53,112,102),15,n=16,bevel=1.5)
        screw(s*53,112,102,9)
        box('Index light', amber,s*24,54,83,8,2,3,.6)
        for j in range(4):
            box('Mount serration',steel,s*44,65+j*9,70,4,4,12,1)
    box('Hood crown', gun,0,114,154,56,45,12,4,0,2)
    box('Rear sight trim', steel,0,91,154,50,1.2,3,.3)
    box('Emitter', ink,0,60,92,22,11,9,2)
    box('Red dot', amber,0,54,92,5,1,3,.4)
    # Two-tone floating shroud and steel barrel.
    tube(ink,211,662,5,19,n=20)
    tube(dark,230,507,5,45,n=8,bevel=3)
    box('Handguard', bronze,0,361,2,85,251,82,14,0,2)
    box('End collar', gun,0,486,3,91,23,91,12)
    box('Retention collar',dark,0,242,5,91,18,92,11)
    for k in range(2):
        box('Identification band', amber,0,266+k*12,3,88,7,86,3)
    for s in [-1,1]:
        for i in range(5):
            for z in [-13,14]:
                box('Recess frame',sand,s*42.7,303+i*37,z,2,30,14,1,0)
                box('Cooling slot',ink,s*43.6,303+i*37,z,2,26,11,1,0)
        panel('Dust cover',steel,s*37,5,[(-15,11),(-9,34),(180,34),(197,23),(187,11)],2)
        box('Guide groove',ink,s*40,79,23,2,147,9,.8)
        box('Latch',gun,s*45,16,23,16,27,17,3)
        box('Lock tab',silver,s*52,16,23,3,19,6,1)
        panel('Reinforcement',dark,s*37,5,[(113,-18),(142,3),(229,3),(218,-44),(144,-44)],2)
        box('Selector',dark,s*44,31,-13,11,37,11,3,17)
        for y,z,r in [(17,-13,8),(97,-8,5),(207,-32,5),(226,21,4),(9,23,4)]:
            screw(s*42,y,z,r)
        for k in range(3):
            box('Squad mark',amber,s*40,139+k*10,-25,2,6,19,.6,-26)
        for k in range(3):
            box('Sling slot',ink,s*32,-177+k*22,-9,2,13,27,.8,-24)
    lettering('AR-30',-40.1,204,-22,16,bone)
    lettering('DL   /   027',-40.1,205,-34,7,sand)
    tube(steel,504,530,5,27,bevel=2)
    tube(bronze,563,578,5,22,n=16,bevel=1)
    tube(gun,608,694,5,27,n=12,bevel=2)
    tube(ink,693,695,5,18,n=18)
    for i in range(3):
        tube(dark,614+i*9,619+i*9,5,29,bevel=1)
        for s in [-1,1]:
            box('Brake vent',ink,s*26,649+i*15,5,2.4,9,13,1)
    box('Front post',dark,0,472,78,11,16,40,2)
    box('Post insert',bone,0,463,95,6,2,6)
    section('AR30_Mag')
    panel('Curved magazine',gun,0,59,[(138,-37),(222,-37),(234,-127),(273,-222),
                                       (181,-250),(149,-139)],5,2)
    box('Floor plate',rubber,0,225,-235,66,105,18,4,16)
    for s in [-1,1]:
        for j in range(3):
            box('Stamp',dark,30*s,157+j*23,-102,3,14,67,1,7)
            box('Stamp',dark,30*s,179+j*23,-182,3,14,72,1,20)
    box('Magazine wrap',bronze,0,194,-144,63,91,24,3,14)
    box('Magazine stripe',amber,0,196,-150,64,91,5,1,14)


def pistol():
    section('K12')
    panel('Polymer lower',dark,0,55,[(-29,3),(193,3),(192,-30),(111,-30),(96,-20),
                                  (48,-17),(39,-71),(7,-171),(-64,-154),(-22,-39),(-38,-19)], 5,2)
    panel('Trigger guard',gun,0,20,[(16,-62),(97,-62),(104,-22),(117,-22),(111,-71),
                                  (101,-76),(16,-76)],3)
    panel('Trigger',bronze,0,15,[(61,-17),(75,-17),(62,-45),(71,-57),(56,-50)],2)
    box('Grip cap',rubber,0,-28,-161,60,85,17,5,12)
    for s in [-1,1]:
        panel('Textured grip',rubber,s*26,9,[(-13,-47),(27,-51),(2,-147),(-50,-138)],3)
        for i in range(6):
            box('Grip tread',gun,s*30,-1-i*4,-65-i*12,4,37,5,1,12)
        screw(s*28,45,-10)
        box('Slide lock',steel,s*31,22,-5,7,41,10,2)
        for i in range(6):
            box('Checkering',dark,s*35,8+i*5,-5,2,2,7,.5,-15)
        box('Release',bronze,s*30,21,-37,8,17,13,2)
    for i in range(4):
        box('Underside rail',ink,0,133+i*15,-30,46,10,11,2)
    tube(steel,58,221,23,14,n=20,bevel=1)
    tube(ink,220,222,23,10,n=20)
    tube(bronze,200,214,23,16,n=16,bevel=1)
    section('K12_Slide')
    box('Slide',bronze,0,86,25,61,229,53,9,0,2)
    box('Top inset',dark,0,89,51,30,188,3,1)
    box('Ejection port',ink,0,83,52,41,66,4,1.8)
    box('Chamber block',steel,0,86,54,35,55,3,1.4)
    box('Chamber indicator',amber,0,57,56,16,4,2,.6)
    box('Striker housing',dark,0,-28,24,39,7,35,3,0,2)
    box('Back plate',gun,0,-32,24,27,3,23,1.4)
    rod('Rear pin',ink,(0,-34,29),(0,-36,29),4)
    for i in range(4):
        box('Back cut',dark,0,-34,15+i*3,19,1,1)
    for s in [-1,1]:
        for k in range(8):
            box('Rear flute',dark,s*30,-14+k*6,25,3,3.5,32,1,-16)
        for k in range(4):
            box('Front flute',gun,s*30,159+k*9,25,3,5,28,1,-19)
        box('Rear iron',dark,s*17,-12,58,17,25,17,3)
        rod('Sight pearl',lime,(s*16,-25,58),(s*16,-26,58),3.3,n=12)
        box('Machined flat',gun,s*30,91,24,2,99,23,.8)
        for k in range(3):
            box('Squad mark',amber,s*31,52+k*8,24,2,4.8,14,.6,-23)
        screw(s*31,132,24,4)
    box('Front iron',dark,0,183,56,10,19,15,2)
    box('Front pearl',amber,0,173,58,6,1,7)
    lettering('K-12',-31.25,120,18,17,bone)
    section('K12_Mag')
    box('Pistol magazine',steel,0,-25,-129,40,59,96,3,15)
    box('Base grip',dark,0,-36,-176,59,82,18,5,12)
    box('Base trim',amber,0,-36,-169,58,80,4,1,12)


def knife():
    section('Talon')
    # Loft the blade through five asymmetric cross sections. The cutting edge,
    # fuller, satin main flat and spine catch light at different angles.
    sections = [(77,30,13,-9,-29,6),(129,32,15,-11,-31,6),
                (243,35,18,-10,-28,5.5),(292,39,21,-7,-26,4.7),
                (344,37,23,4,-12,3.3),(399,29,28,27,26,.25)]
    for side in [-1,1]:
        rows = []
        for y,top,spine,mid,bottom,w in sections:
            rows.append([(0,y,top),(side*w*.68,y,top-.18*(top-spine)),(side*w,y,spine),
                         (side*w,y,mid),(side*w*.74,y,mid-.48*(mid-bottom)),(0,y,bottom)])
        for layer,mat in enumerate([silver,steel,gun,silver,edge]):
            verts=[r[j] for r in rows for j in (layer,layer+1)]
            faces=[(i,i+1,i+3,i+2) for i in range(0,len(verts)-2,2)]
            if side==-1:
                faces=[f[::-1] for f in faces]
            data=bpy.data.meshes.new('Ground steel')
            data.from_pydata([Vector(v)*.001 for v in verts],[],faces)
            piece('Honed bevel',data,mat,(0,0,0))
        panel('Fuller',ink,side*6.1,1,[(116,5),(132,11),(234,14),(222,9),(132,5)])
        for k in range(3):
            box('Blade mark',amber,side*6.4,99+k*8,0,1.2,4,15,.35,-21)
        for k in range(6):
            box('Jimping',dark,side*3,91+k*8,29.5,4,4,5,.6)
    lettering('T A L O N',-6.8,202,-7,10,bone)
    panel('Crossguard',dark,0,43,[(62,-53),(86,-48),(94,-37),(84,-30),
                                 (83,39),(73,51),(63,44),(69,19)],4,2)
    tube(amber,54,66,0,31,n=12,bevel=2)
    tube(rubber,-116,56,0,27,r2=24,bevel=2)
    for i in range(10):
        tube(gun,-100+i*15,-90+i*15,0,29,n=12,bevel=1)
    tube(bronze,-123,-108,0,30,bevel=2)
    for s in [-1,1]:
        for y in (59,-115):
            screw(s*29,y,0,4)


def gloves(index, desert=False):
    section(['AR30_Hands','K12_Hands'][index])
    # Palm, flexed finger segments, cuff, canvas sleeve and seam bands.
    for left in ([False,True] if index==0 else [False]):
        s = -1 if left else 1
        y = 374 if left else (6 if index==0 else 2)
        z = -42 if left else -86
        x = -42 if left else 27
        wrist = Vector((x+s*20,y-50,z-24))
        elbow = Vector((x+s*172,y-376,z-173))
        def band(a,b,r,r2,mat):
            rod('Sleeve',mat,wrist.lerp(elbow,a),wrist.lerp(elbow,b),r,r2,n=12,bevel=1.3)
        band(0,.24,42,53,rubber)
        band(.10,.13,50,50,leather)
        band(.135,.22,50,54,dark)
        band(.22,.98,60,85,canvas)
        band(.225,.273,65,66,canvas_edge)
        band(.29,.32,64,68,canvas)
        band(.36,.42,68,70,canvas_edge)
        band(.68,.725,80,82,canvas_edge)
        box('Palm',leather,x,y,z,56,108,79,19,7,3)
        box('Back of glove',rubber,x+s*22,y-5,z,26,93,65,11,4,2)
        for j in range(4):
            if left:
                cy=y+34-j*22
                a=(x,cy,z-10)
                b=(x-s*39,cy,z-12)
                tip=(x-s*71,cy,z+7)
            elif desert and j == 0:
                # The index finger rests inside the trigger guard.
                a=(x+8,22,-50)
                b=(x,60,-42)
                tip=(-5,70,-41)
            elif desert:
                # Wrap around the sloped front of the Meshy grips.
                cz = (-50,-76,-97,-118)[j]
                front = ((65,38,31,22) if index==1 else (64,38,33,21))[j]
                a = (x+7,front-25,cz)
                b = (4,front+6,cz)
                tip = (-26,front-2,cz)
                rod('Curled tip',leather,tip,(-34,front-25,cz+1),11,9,10,2)
            else:
                cz=z+32-20*j
                a=(x+8,y+18,cz)
                b=(x-10,y+51-j*3,cz)
                tip=(x-51,y+39-j*3,cz+2)
            rod('Glove finger',leather,a,b,12,11,9,2)
            rod('Finger pad',rubber,b,tip,11.8,10,9,2)
            rod('Knuckle',dark,Vector(a).lerp(Vector(b),.34),Vector(a).lerp(Vector(b),.73),13,n=8)
        thumb=(x-s*21,y-22,z+23)
        end=(x-s*61,y+19,z+28)
        if left:
            thumb=(-57,y-21,-24)
            end=(-56,y+38,12)
        elif desert:
            thumb=(9,-51,-66)
            end=(-33,-30,-57)
            rod('Thumb joint',leather,end,(-35,2,-52),15,13,10,3)
            rod('Thumb tip',rubber,(-35,-9,-54),(-35,12,-50),14,12,10,2)
        rod('Thumb',leather,thumb,end,17,14,10,3)
        rod('Thumb pad',rubber,Vector(thumb).lerp(Vector(end),.7),Vector(end)+Vector((0,6,2)),16,13,10,2)


def ball(name, mat, pos, r):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=r*.001)
    data = bpy.data.meshes.new(name)
    bm.to_mesh(data)
    bm.free()
    return piece(name, data, mat, pos)


def knife_glove():
    """Right fist in a sabre grip around the scaled Talon handle, thumb along the spine."""
    section('Talon_Hands')

    def chain(points, radii, mats):
        for i, mat in enumerate(mats):
            rod('Glove finger', mat, points[i], points[i+1], radii[i], radii[i+1], 12)
            ball('Finger joint', mat, points[i+1], radii[i+1]*1.02)

    wrist = Vector((33,-66,-7))
    # The palm lies on the right of the handle, from the heel to a raked knuckle row.
    heel = [(-74,20),(-76,-20),(-50,-36),(-28,-39),(44,-21),(54,-3),(46,17),(12,30),(-40,31)]
    panel('Palm', leather, 29, 29, heel, 10, 4)
    panel('Back of glove', rubber, 43, 9, [(-50,15),(-50,-18),(-28,-27),(28,-14),(36,1),(28,13),(4,20)], 3, 3)
    ball('Palm heel', leather, (14,-42,22), 15)
    ball('Wrist', leather, wrist, 29)
    for j in range(4):
        y, z, r = 41-j*23.5, -5-j*6.5, (12.2,12.6,12.2,11)[j]
        knuckle = (35,y,z)
        points = [knuckle, (27,y+5,z*.3-29), (-13,y+4,-29), (-29,y,-9), (-25,y-3,9)]
        ball('Knuckle', rubber, (39,y,z), r*1.08)
        chain(points, [r*1.06,r,r*.93,r*.9,r*.8], [leather,leather,leather,rubber])
    # The thumb presses forward along the handle and locks over the index finger.
    chain([(17,-36,24),(3,-8,31),(-13,20,27),(-18,41,19)], [16,13.5,12,10], [leather,leather,rubber])
    # The forearm turns at the wrist, which is the origin of its mesh. It lies along the weapon axis.
    section('Talon_Arm')
    for a, b, r, r2, mat in [(0,44,27,34,leather), (27,38,34,35,rubber), (38,92,37,43,dark),
                             (57,69,42,43,leather), (84,420,47,76,canvas), (86,100,51,52,canvas_edge),
                             (138,154,57,58,canvas_edge), (262,278,69,70,canvas_edge)]:
        rod('Sleeve', mat, (0,-a,0), (0,-b,0), r, r2, n=18, bevel=1.3)


def bake(group, graph, palette):
    # Freeze evaluated bevels and bake the palette into a single vertex colour
    # attribute. Each rigid/animated part then costs one draw call.
    verts, faces, colors = [], [], []
    for source in group.objects:
        obj = source.evaluated_get(graph)
        m = obj.to_mesh()
        offset = len(verts)
        verts.extend(obj.matrix_world @ v.co for v in m.vertices)
        base = source.data.materials[0].diffuse_color
        for f in m.polygons:
            faces.append([i+offset for i in f.vertices])
            normal = obj.matrix_world.to_3x3() @ f.normal
            # Give small bevels a brushed edge and darken undersides.
            k = 1.24 if max(map(abs,normal)) < .93 else 1
            k *= 1 + .09*normal.z
            colors.append(tuple(min(1,base[i]*k) for i in range(3))+(1,))
        obj.to_mesh_clear()
    data = bpy.data.meshes.new(group.name)
    data.from_pydata(verts, [], faces)
    data.update()
    attr = data.color_attributes.new(name='Color', type='BYTE_COLOR', domain='CORNER')
    attr.data.foreach_set('color', [v for p, col in zip(data.polygons,colors) for _ in p.loop_indices for v in col])
    node = bpy.data.objects.new(group.name, data)
    bpy.context.scene.collection.objects.link(node)
    data.materials.append(palette)
    log(f'{node.name}: {sum(len(f)-2 for f in faces)} triangles')
    return node


def export():
    bpy.context.view_layer.update()
    groups = list(bpy.context.scene.collection.children)
    palette = material('Dustline steel', 'ffffff')
    graph = bpy.context.evaluated_depsgraph_get()
    nodes = [bake(g,graph,palette) for g in groups]
    bpy.ops.object.select_all(action='DESELECT')
    for node in nodes:
        node.select_set(True)
    result = bpy.ops.export_scene.gltf(
        filepath=str(ART/'legacy.glb'), export_format='GLB',
        use_selection=True, export_yup=True, export_animations=False,
        export_vertex_color='ACTIVE', export_texcoords=False, export_cameras=False)
    assert 'FINISHED' in result
    for node in nodes:
        bpy.data.objects.remove(node, do_unlink=True)
    # Arrange the original, individually editable parts for the Blender file.
    for g in groups:
        slot = g.name.split('_')[0]
        shift = {'AR30':(0,-.24,.32),'K12':(0,-.12,-.05),'Talon':(0,-.19,-.37)}[slot]
        for o in g.objects:
            o.location += Vector(shift)
        if g.name.endswith(('_Hands','_Arm')):
            g.hide_viewport = g.hide_render = True
    for area in bpy.context.screen.areas:
        if area.type=='VIEW_3D':
            view = area.spaces.active
            view.region_3d.view_location=(0,0,0)
            view.region_3d.view_distance=1.55
            view.region_3d.view_rotation=Vector((1,.25,-.18)).to_track_quat('-Z','Y')
            view.region_3d.view_perspective='ORTHO'
            view.shading.color_type='MATERIAL'
            view.shading.show_cavity=True
            view.overlay.show_overlays=False
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(ART/'Dustline.blend'),compress=True)
    log('Export complete')


def setup():
    global ink, dark, gun, steel, silver, edge, bronze, sand, bone, amber, teal, lime
    global rubber, leather, canvas, canvas_edge
    bpy.ops.wm.read_factory_settings(use_empty=True)
    ink = material('Recess','0d1219')
    dark = material('Carbon','20272e')
    gun = material('Gunmetal','394553')
    steel = material('Milled steel','606e7a')
    silver = material('Brushed steel','99acba')
    edge = material('Polished edge','e2ebe8')
    bronze = material('Desert bronze','ac794a')
    sand = material('FDE','e6bb7d')
    bone = material('Stencil','fff1cd')
    amber = material('Signal orange','ff7817')
    teal = material('Coated glass','48adc4')
    lime = material('Sight','beff82')
    rubber = material('Rubber','161a20',0)
    leather = material('Leather','322c28',0)
    canvas = material('Canvas','5d5642',0)
    canvas_edge = material('Silk seam','494133',0)


if __name__ == '__main__':
    try:
        setup()
        rifle()
        pistol()
        knife()
        for i in range(2):
            gloves(i)
        knife_glove()
        export()
    except Exception:
        log(traceback.format_exc())
        raise
