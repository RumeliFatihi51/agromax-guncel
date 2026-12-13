"""Build AgroMax's original survey quadcopter GLB with Blender in background."""
import math
from pathlib import Path
import sys

import bpy
import numpy as np
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
target = Path(sys.argv[sys.argv.index("--") + 1]).resolve()


def material(name, color, roughness, metal=0, emission=None):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1)
    mat.use_nodes = True
    node = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    node.inputs["Base Color"].default_value = (*color, 1)
    node.inputs["Roughness"].default_value = roughness
    node.inputs["Metallic"].default_value = metal
    if emission:
        node.inputs["Emission Color"].default_value = (*color, 1)
        node.inputs["Emission Strength"].default_value = emission
    return mat


def finish_maps(mat, kind, base):
    size = 512
    y, x = np.mgrid[0:size, 0:size] / size
    grit = np.random.default_rng(62).random((size, size))
    if kind == "weave":
        direction = np.where((np.floor(x*22) + np.floor(y*18)) % 2 == 0, x, y)
        grain = .048 * np.cos(direction * 44 * math.tau) + .023 * (grit - .5)
    elif kind == "metal":
        grain = .027 * np.cos(y * 143 * math.tau) + .032 * (grit - .5)
    else:
        grain = .038 * (grit - .5) + .009 * np.sin(x * 117 * math.tau) * np.sin(y * 91 * math.tau)
    tree = mat.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")

    def texture(name, rgb, colors):
        data = np.ones((size, size, 4), dtype=np.float32)
        data[:, :, :3] = np.clip(rgb, 0, 1)
        image = bpy.data.images.new(name, width=size, height=size, alpha=True)
        image.colorspace_settings.name = colors
        image.pixels.foreach_set(data.ravel())
        image.pack()
        tex = tree.nodes.new("ShaderNodeTexImage")
        tex.image = image
        return tex

    tint = np.power(base, 1/2.2)
    paint = texture(kind + " color", tint[None,None,:] * (1 + grain[:,:,None]*2), "sRGB")
    tree.links.new(paint.outputs["Color"], shader.inputs["Base Color"])
    dx = np.roll(grain, 1, 1) - np.roll(grain, -1, 1)
    dy = np.roll(grain, 1, 0) - np.roll(grain, -1, 0)
    vectors = np.stack((dx*1.5, dy*1.5, np.ones_like(dx)), axis=2)
    vectors /= np.linalg.norm(vectors, axis=2)[:,:,None]
    height = texture(kind + " micro normal", vectors*.5+.5, "Non-Color")
    normals = tree.nodes.new("ShaderNodeNormalMap")
    normals.inputs["Strength"].default_value = .62 if kind == "weave" else .28
    tree.links.new(height.outputs["Color"], normals.inputs["Color"])
    tree.links.new(normals.outputs["Normal"], shader.inputs["Normal"])


shell = material("Satin ceramic over alloy", (.41, .48, .43), .32, .20)
panels = material("Smoked graphite", (.072, .088, .088), .37, .38)
carbon = material("Satin carbon composite", (.025, .037, .038), .34, .32)
aluminum = material("Machined aluminum", (.19, .222, .23), .27, .78)
rubber = material("Landing skid elastomer", (.019, .024, .022), .82)
lime = material("Field identification amber", (.84, .42, .056), .38, .14)
glass = material("Multicoated optical glass", (.035, .104, .16), .065, .62)
steel = material("Fasteners anodized", (.085, .1, .106), .36, .8)
green = material("Green position lamp", (.05, .65, .22), .31, emission=2.4)
red = material("Red position lamp", (.68, .035, .012), .32, emission=2.4)
lightpipe = material("Rear double status bar", (.045,.56,.39), .32, emission=1.45)
black = material("Gasket and inset recesses", (.014,.017,.016), .70)
finish_maps(carbon, "weave", np.array((.035,.045,.047)))
finish_maps(aluminum, "metal", np.array((.24,.26,.29)))
finish_maps(shell, "paint", np.array((.41,.48,.43)))

bpy.ops.object.empty_add(type="PLAIN_AXES")
aircraft = bpy.context.object
aircraft.name = "AgroMax survey quad / visual airframe"


def finish(obj, name, mat, parent=aircraft, smooth=True):
    obj.name = name
    obj.parent = parent
    obj.data.materials.append(mat)
    if smooth and obj.type == "MESH":
        for face in obj.data.polygons:
            face.use_smooth = True
    return obj


def soften(obj, width, segments=3):
    bevel = obj.modifiers.new("Manufactured radii", "BEVEL")
    bevel.width = width
    bevel.segments = segments
    bevel.affect = "EDGES"
    normal = obj.modifiers.new("Weighted corner normals", "WEIGHTED_NORMAL")
    normal.keep_sharp = True
    bevel.harden_normals = True
    return obj


def box(name, xyz, dims, mat, radius=.013, parent=aircraft):
    bpy.ops.mesh.primitive_cube_add(size=1, location=xyz)
    obj = bpy.context.object
    obj.dimensions = dims
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return soften(finish(obj, name, mat, parent, False), radius)


def cylinder(name, xyz, diameter, length, mat, normal=(0, 0, 1), sides=32, parent=aircraft):
    bpy.ops.mesh.primitive_cylinder_add(vertices=sides, radius=diameter/2, depth=length, location=xyz)
    obj = bpy.context.object
    obj.rotation_euler = Vector(normal).to_track_quat("Z", "Y").to_euler()
    return soften(finish(obj, name, mat, parent), min(.0028, length*.23), 2)


def tube(name, a, b, diameter, mat, sides=24):
    a, b = Vector(a), Vector(b)
    return cylinder(name, (a+b)/2, diameter, (b-a).length, mat, b-a, sides)


def loft(name, rings, mat):
    vertices, faces = [], []
    sides = 32
    min_y, max_y = rings[0][0], rings[-1][0]
    for y, width, base, top in rings:
        for k in range(sides):
            angle = k * math.tau / sides
            a, b = math.cos(angle), math.sin(angle)
            x = width * math.copysign(abs(a)**.56,a)
            z = (top+base)*.5 - (top-base)*.5 * math.copysign(abs(b)**.64,b)
            vertices.append((x, y, z))
    for i in range(len(rings)-1):
        for k in range(sides):
            j = (k+1)%sides
            faces.append((i*sides+k, i*sides+j, (i+1)*sides+j, (i+1)*sides+k))
    faces.extend([tuple(reversed(range(sides))),tuple(range(len(vertices)-sides,len(vertices)))])
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.validate()
    mesh.update()
    uv = mesh.uv_layers.new()
    for face in mesh.polygons:
        if len(face.vertices) == sides:
            ring = rings[mesh.loops[face.loop_indices[0]].vertex_index//sides]
            for loop in face.loop_indices:
                x, _, z = vertices[mesh.loops[loop].vertex_index]
                uv.data[loop].uv = (.5 + x/(2*ring[1]), (z-ring[2])/(ring[3]-ring[2]))
            continue
        for loop in face.loop_indices:
            i = mesh.loops[loop].vertex_index
            seam = i%sides == 0 and face.vertices[0]%sides == sides-1
            u = (i%sides + (sides if seam else 0))/sides
            uv.data[loop].uv = (u, (vertices[i][1]-min_y)/(max_y-min_y))
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return soften(finish(obj,name,mat),.009,3)


def decal(word, xyz, size, mat):
    data = bpy.data.curves.new(word, "FONT")
    data.body = word
    data.align_x = "CENTER"
    data.size = size
    data.resolution_u = 5
    obj = bpy.data.objects.new(word,data)
    bpy.context.collection.objects.link(obj)
    obj.location = xyz
    obj.parent = aircraft
    data.materials.append(mat)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.object.convert(target="MESH")


loft("Composite lower frame", [(-.34,.126,.008,.091),(-.24,.195,.001,.12),(.18,.198,.001,.12),
                                (.32,.155,.014,.10),(.37,.109,.038,.091)], carbon)
loft("One-piece aerodynamic shell", [(-.325,.115,.084,.128),(-.24,.171,.084,.198),(-.085,.176,.086,.23),
                                      (.12,.177,.086,.213),(.27,.14,.086,.169),(.355,.087,.082,.121)], shell)
box("GNSS antenna cover", (0,-.143,.221), (.137,.111,.036), panels,.016)
box("Flight status recess",(0,-.325,.095),(.17,.036,.038),black,.006)
for x in [-.047,.047]:
    box("Rear status lightpipe",(x,-.345,.098),(.073,.008,.008),lightpipe,.002)
box("Battery release rail",(0,-.306,.067),(.166,.067,.016),aluminum,.006)
for x in [-.037,-.018,0,.018,.037]:
    box("Latch grip",(x,-.332,.078),(.009,.029,.007),rubber,.002)
box("Rear battery enclosure", (0,-.22,.034), (.249,.235,.116), panels,.026)
box("Camera gimbal bracket", (0,.205,-.037), (.205,.159,.078), aluminum,.018)
gimbal = box("Three-axis camera body", (0,.241,-.152), (.161,.159,.127), panels,.028)
for side in [-1,1]:
    cylinder("Gimbal servo", (.096*side,.238,-.119), .076,.023, aluminum, (1,0,0))
    tube("Gimbal support", (.096*side,.208,-.053),(.096*side,.238,-.116),.023,carbon)
    box("Arm root fairing",(.173*side,.138,.07),(.083,.164,.097),panels)
    box("Rear side grille",(.170*side,-.141,.133),(.022,.146,.047),black,.007)
    box("Sealed side panel",(.178*side,.032,.095),(.020,.151,.051),panels,.009)
    box("Panel inset",(.189*side,.019,.094),(.005,.093,.019),black,.002)
    box("Side survey marking",(.191*side,.012,.107),(.004,.088,.005),lime,.001)
    for y in [-.041,.10]:
        cylinder("Side panel fastener",(.190*side,y,.093),.013,.006,steel,(1,0,0),sides=16)
    for i in range(5):
        box("Vent fin",(.181*side,-.195+.023*i,.135),(.016,.006,.034),aluminum,.002)
    for fore in [-1,1]:
        x, y = .47*side, .44*fore
        tube("Carbon boom",(.147*side,.17*fore,.076),(x,y,.098),.076,carbon)
        collar=box("Motor root fairing", (x*.86,y*.86,.102),(.114,.152,.086),panels,.02)
        collar.rotation_euler.z = -math.atan2(x,y)
        cylinder("Motor pedestal",(x,y,.106),.126,.062,panels)
        cylinder("Brushless motor housing",(x,y,.154),.104,.049,aluminum)
        cylinder("Motor cap",(x,y,.181),.087,.012,panels)
        for j in range(12):
            phase=j*math.tau/12
            fin=box("Motor cooling flute",(x+.051*math.cos(phase),y+.051*math.sin(phase),.150),(.009,.007,.025),steel,.0014)
            fin.rotation_euler.z=phase
        cylinder("Motor isolator",(x,y,.110),.128,.010,rubber)
        tube("Arm wiring sleeve",(.195*side,.191*fore,.043),(x*.93,y*.93,.068),.013,rubber)
        cylinder("Motor retaining ring",(x,y,.167),.11,.01,lime if fore==1 else steel)
        for k in range(4):
            angle=k*math.tau/4+.3
            cylinder("Motor retaining screw", (x+.044*math.cos(angle),y+.044*math.sin(angle),.186),.011,.007,steel,sides=12)
        cylinder("Navigation lamp",(x+.042*side,y+.04*fore,.114),.022,.013,green if side==1 else red)
        bpy.ops.object.empty_add(type="PLAIN_AXES",location=(x,y,.198))
        pivot=bpy.context.object
        pivot.name=f"SurveyRotor_{side}_{fore}"
        pivot.parent=aircraft
        cylinder("Propeller hub",(0,0,.006),.04,.02,aluminum,parent=pivot)
        for reverse in [0,math.pi]:
            points=[(.011,-.021),(.064,-.023),(.126,-.013),(.181,.003),(.182,.021),(.108,.021),(.053,.017),(.016,.013)]
            flip=1 if reverse==0 else -1
            verts=[(x*flip,y*flip,.004+(.011 if j<4 else 0)) for j,(x,y) in enumerate(points)]
            mesh=bpy.data.meshes.new("Wide chord blade")
            mesh.from_pydata(verts,[],[tuple(range(len(verts)))])
            obj=bpy.data.objects.new("Composite propeller blade",mesh)
            bpy.context.collection.objects.link(obj)
            finish(obj,obj.name,carbon,pivot)
            solid=obj.modifiers.new("Blade thickness","SOLIDIFY")
            solid.thickness=.004
            soften(obj,.003,2)
            tip=box("High visibility propeller tip",(.171*flip,.012*flip,.012),(.017,.021,.007),lime,.003,pivot)
        tube("Landing strut",(.078*side,.153*fore,.024),(.182*side,.231*fore,-.253),.037,carbon)
        tube("Landing brace",(.145*side,.132*fore,-.09),(.177*side,.232*fore,-.253),.022,panels)
    tube("Landing skid",(.182*side,-.303,-.255),(.182*side,.319,-.255),.037,rubber)
    tube("Curved skid nose",(.182*side,.319,-.255),(.182*side,.38,-.213),.037,rubber)
    for fore in [-1,1]:
        box("Skid foot",(.182*side,.238*fore,-.277),(.07,.091,.03),rubber,.007)
        for back in [-1,1]:
            cylinder("Frame countersunk bolt",(.12*side,.178*back,.095),.021,.011,steel,sides=12)

cylinder("Lens machined barrel",(0,.328,-.149),.119,.049,aluminum,(0,1,0))
cylinder("Lens focus ring",(0,.353,-.149),.103,.021,carbon,(0,1,0))
cylinder("Optical aperture",(0,.367,-.149),.075,.012,rubber,(0,1,0))
cylinder("Coated front optic",(0,.375,-.149),.062,.007,glass,(0,1,0))
bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=1, location=(0,.379,-.149))
optic = bpy.context.object
optic.scale=(.025,.006,.025)
finish(optic,"Convex lens element",glass)
cylinder("Focus lock ring",(0,.342,-.149),.122,.009,aluminum,(0,1,0))
for x in [-.049,.049]:
    for z in [-.179,-.119]:
        cylinder("Camera face screw",(x,.327,z),.012,.005,steel,(0,1,0),sides=16)
for side in [-1,1]:
    cylinder("Front ranging aperture",(.045*side,.35,.086),.023,.016,glass,(0,1,0))
tube("Data antenna",(0,-.27,.115),(0,-.39,.208),.018,rubber)
decal("AGROMAX", (0,.019,.225),.046,carbon)
decal("FIELD SURVEY  /  A04",(0,-.060,.230),.014,panels)
# Converted label curves and custom blade meshes have no default UV layer.
# Give these mesh primitives a stable mapping before exporting their PBR material.
for obj in bpy.context.scene.objects:
    if obj.type != "MESH" or not len(obj.data.vertices) or obj.data.uv_layers:
        continue
    mesh = obj.data
    uv_layer = mesh.uv_layers.new(name="Surface UV")
    bounds = [(min(v.co[i] for v in mesh.vertices), max(v.co[i] for v in mesh.vertices)) for i in range(3)]
    u, v = sorted(range(3), key=lambda i: bounds[i][1]-bounds[i][0], reverse=True)[:2]
    for i, loop in enumerate(mesh.loops):
        point = mesh.vertices[loop.vertex_index].co
        uv_layer.data[i].uv = tuple((point[a]-bounds[a][0]) / max(.0001,bounds[a][1]-bounds[a][0]) for a in (u,v))

target.parent.mkdir(parents=True,exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(target),export_format="GLB",export_apply=True,export_yup=True)
print(target.name, target.stat().st_size)
