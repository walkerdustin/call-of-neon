import bpy
import bmesh
import math
import os
import random
from mathutils import Vector

OUT_PATH = os.path.abspath(os.path.join("public", "assets", "models", "c4_charge.glb"))
PREVIEW_PATH = r"C:\Users\du-wa\.t3\userdata\providers\antigravity\ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32\antigravity-acp\brain\e734e109-7911-49ff-b3a3-4c8fbb763b20\scratch\c4_v7_preview.png"
TEX_CONCRETE = os.path.abspath("public/assets/textures/dirty_concrete/nor_gl.jpg")
TEX_METAL = os.path.abspath("public/assets/textures/metal_plate_02/nor_gl.jpg")

bpy.ops.wm.read_factory_settings(use_empty=True)

# Generate a gritty military M112 OD-Green canvas-wrapped C4 texture + red 7-segment LCD texture procedurally in Blender!
def make_od_canvas_image():
    w, h = 512, 512
    img = bpy.data.images.new("C4CanvasTex", width=w, height=h)
    px = [0.0] * (w * h * 4)
    rng = random.Random(42)
    for y in range(h):
        # Subtle canvas weave + dark grime gradient near edges
        edge_y = min(y, h - 1 - y) / (h * 0.25)
        edge_y = min(1.0, edge_y)
        weave_y = 0.015 if (y % 4) < 2 else -0.015
        for x in range(w):
            edge_x = min(x, w - 1 - x) / (w * 0.25)
            edge_x = min(1.0, edge_x)
            weave_x = 0.014 if (x % 4) < 2 else -0.014
            grime = 0.72 + 0.28 * (edge_x * edge_y)
            noise = (rng.random() - 0.5) * 0.045
            # Dark tactical military olive-drab (#2e3424 -> linear ~0.045, 0.055, 0.028)
            r = max(0.01, (0.068 + weave_x + weave_y + noise) * grime)
            g = max(0.01, (0.082 + weave_x + weave_y + noise) * grime)
            b = max(0.01, (0.044 + weave_x + weave_y + noise) * grime)
            # Subtle dark yellow-tan military stencil band across middle
            if 220 <= y <= 292 and 60 <= x <= 452:
                if (y in range(220, 226)) or (y in range(286, 292)):
                    r, g, b = 0.26, 0.21, 0.06
                elif 238 <= y <= 274 and ((x - 80) % 44 < 26):
                    r, g, b = 0.22, 0.19, 0.09
            idx = (y * w + x) * 4
            px[idx] = r
            px[idx + 1] = g
            px[idx + 2] = b
            px[idx + 3] = 1.0
    img.pixels.foreach_set(px)
    img.pack()
    return img

def make_led_countdown_image():
    w, h = 256, 128
    img = bpy.data.images.new("C4CountdownTex", width=w, height=h)
    px = [0.0] * (w * h * 4)
    # Dark smoked glass background
    for i in range(0, len(px), 4):
        px[i], px[i+1], px[i+2], px[i+3] = 0.015, 0.005, 0.005, 1.0

    def draw_rect(x0, y0, x1, y1, col):
        for y in range(max(0, y0), min(h, y1)):
            for x in range(max(0, x0), min(w, x1)):
                idx = (y * w + x) * 4
                px[idx], px[idx+1], px[idx+2] = col

    # Crisp glowing crimson 7-segment "03" + armed bars!
    red = (1.0, 0.10, 0.05)
    # Digit '0' (left)
    draw_rect(36, 92, 92, 106, red)
    draw_rect(36, 22, 92, 36, red)
    draw_rect(36, 22, 50, 106, red)
    draw_rect(78, 22, 92, 106, red)
    # Colon
    draw_rect(118, 72, 130, 84, red)
    draw_rect(118, 42, 130, 54, red)
    # Digit '3' (right)
    draw_rect(152, 92, 212, 106, red)
    draw_rect(152, 58, 212, 70, red)
    draw_rect(152, 22, 212, 36, red)
    draw_rect(198, 22, 212, 106, red)

    img.pixels.foreach_set(px)
    img.pack()
    return img

img_od = make_od_canvas_image()
img_lcd = make_led_countdown_image()
img_nor_c = bpy.data.images.load(TEX_CONCRETE)
img_nor_c.pack()
img_nor_m = bpy.data.images.load(TEX_METAL)
img_nor_m.pack()

def make_mat(name, col, met=0.1, rough=0.7, em=None, em_s=0.0, img=None, nor_img=None, nor_str=0.6):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*col, 1.0)
    bsdf.inputs["Metallic"].default_value = met
    bsdf.inputs["Roughness"].default_value = rough
    if img:
        tc = nt.nodes.new("ShaderNodeTexImage")
        tc.image = img
        nt.links.new(tc.outputs["Color"], bsdf.inputs["Base Color"])
    if nor_img:
        tn = nt.nodes.new("ShaderNodeTexImage")
        tn.image = nor_img
        tn.image.colorspace_settings.name = 'Non-Color'
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nm.inputs["Strength"].default_value = nor_str
        nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    if em:
        if img:
            te = nt.nodes.new("ShaderNodeTexImage")
            te.image = img
            nt.links.new(te.outputs["Color"], bsdf.inputs["Emission Color"])
        else:
            bsdf.inputs["Emission Color"].default_value = (*em, 1.0)
        bsdf.inputs["Emission Strength"].default_value = em_s
    return m

mat_pack = make_mat("C4OlivePack", (0.08, 0.095, 0.055), met=0.04, rough=0.84, img=img_od, nor_img=img_nor_c, nor_str=0.75)
mat_strap = make_mat("C4WebbingStrap", (0.025, 0.027, 0.030), met=0.08, rough=0.78, nor_img=img_nor_c, nor_str=0.45)
mat_case = make_mat("C4DetonatorBody", (0.045, 0.048, 0.054), met=0.78, rough=0.38, nor_img=img_nor_m, nor_str=0.35)
mat_metal = make_mat("C4Metal", (0.36, 0.39, 0.43), met=0.92, rough=0.28, nor_img=img_nor_m, nor_str=0.25)
mat_brass = make_mat("C4BlastingCap", (0.68, 0.50, 0.20), met=0.94, rough=0.24)
mat_screen = make_mat("C4LcdScreen", (0.04, 0.01, 0.01), met=0.05, rough=0.14, em=(1.0, 0.12, 0.06), em_s=3.4, img=img_lcd)
mat_led = make_mat("C4ArmedLed", (1.0, 0.06, 0.06), met=0.0, rough=0.15, em=(1.0, 0.06, 0.06), em_s=12.0)
mat_wire_r = make_mat("C4WireRed", (0.48, 0.05, 0.05), met=0.08, rough=0.48)
mat_wire_y = make_mat("C4WireYellow", (0.58, 0.42, 0.05), met=0.08, rough=0.48)

root = bpy.data.objects.new("C4Root", None)
bpy.context.scene.collection.objects.link(root)

def add_box(name, size, loc, rot=(0,0,0), bevel=0.004, mat=mat_pack):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)
    # Generate clean box UVs so canvas & LCD textures map sharply!
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        for loop in f.loops:
            co = loop.vert.co
            if abs(n.y) > 0.5:
                u = (co.x / max(0.001, size[0])) + 0.5
                v = (co.z / max(0.001, size[2])) + 0.5
            elif abs(n.x) > 0.5:
                u = (co.y / max(0.001, size[1])) + 0.5
                v = (co.z / max(0.001, size[2])) + 0.5
            else:
                u = (co.x / max(0.001, size[0])) + 0.5
                v = (co.y / max(0.001, size[1])) + 0.5
            loop[uv_layer].uv = (u, v)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons: p.use_smooth = True
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    o.location = loc
    o.rotation_euler = rot
    o.data.materials.append(mat)
    es = o.modifiers.new(name="EdgeSplit", type='EDGE_SPLIT')
    es.split_angle = math.radians(36.0)
    o.parent = root
    return o

def add_cyl(name, r, h, loc, rot=(0,0,0), mat=mat_metal, segs=18):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r, radius2=r, depth=h)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons: p.use_smooth = True
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    o.location = loc
    o.rotation_euler = rot
    o.data.materials.append(mat)
    o.parent = root
    return o

# Heavy Steel Magnetic Breaching Backplate (mounts flush onto steel door!)
add_box("Backplate", (0.256, 0.012, 0.228), (0.0, -0.006, 0.0), bevel=0.002, mat=mat_case)

# Dual M112 OD-Green Demolition Bricks (slightly organic chamfered bricks!)
add_box("C4BrickL", (0.108, 0.056, 0.206), (-0.060, -0.036, 0.0), bevel=0.009, mat=mat_pack)
add_box("C4BrickR", (0.108, 0.056, 0.206), ( 0.060, -0.036, 0.0), bevel=0.009, mat=mat_pack)

# Heavy Tactical Black Nylon Webbing Straps + Steel Tension Buckles
add_box("StrapTop", (0.244, 0.062, 0.026), (0.0, -0.036,  0.062), bevel=0.0025, mat=mat_strap)
add_box("StrapBot", (0.244, 0.062, 0.026), (0.0, -0.036, -0.062), bevel=0.0025, mat=mat_strap)
add_box("BuckleL", (0.022, 0.008, 0.032), (-0.088, -0.068,  0.062), bevel=0.0015, mat=mat_metal)
add_box("BuckleR", (0.022, 0.008, 0.032), ( 0.088, -0.068, -0.062), bevel=0.0015, mat=mat_metal)

# Ruggedized Military RF Detonator Receiver Module + Recessed Red 7-Segment Timer Display!
add_box("DetHousing", (0.102, 0.028, 0.124), (0.0, -0.072, 0.006), bevel=0.0035, mat=mat_case)
add_box("DetBezel", (0.080, 0.008, 0.046), (0.0, -0.086, 0.038), bevel=0.0015, mat=mat_metal)
add_box("DetScreen", (0.070, 0.004, 0.036), (0.0, -0.089, 0.038), bevel=0.0005, mat=mat_screen)
# Blinking Crimson Armed Indicator LED + Protective Collar
add_cyl("LedBezel", 0.011, 0.006, (0.028, -0.086, -0.016), rot=(math.pi/2, 0, 0), mat=mat_metal)
add_cyl("C4Led", 0.008, 0.009, (0.028, -0.088, -0.016), rot=(math.pi/2, 0, 0), mat=mat_led)
# Ruggedized Keypad Buttons (3x3)
for r in range(3):
    for c in range(3):
        add_box(f"Btn_{r}_{c}", (0.011, 0.005, 0.009), (-0.028 + c * 0.017, -0.087, -0.004 - r * 0.016), bevel=0.001, mat=mat_metal)

# Tactical Stubby RF Antenna + Crimped Brass Blasting Caps + Insulated Leads
add_cyl("AntennaBase", 0.008, 0.018, (-0.034, -0.070, 0.076), mat=mat_metal)
add_cyl("AntennaRod", 0.0035, 0.095, (-0.034, -0.070, 0.128), mat=mat_strap)
add_cyl("BlastingCapL", 0.0065, 0.034, (-0.062, -0.044, 0.102), rot=(0, 0.22, 0), mat=mat_brass)
add_cyl("BlastingCapR", 0.0065, 0.034, ( 0.062, -0.044, 0.102), rot=(0, -0.22, 0), mat=mat_brass)
add_cyl("WireL", 0.0032, 0.068, (-0.046, -0.058, 0.086), rot=(0.35, -0.58, 0), mat=mat_wire_r)
add_cyl("WireR", 0.0032, 0.068, ( 0.046, -0.058, 0.086), rot=(0.35,  0.58, 0), mat=mat_wire_y)

bpy.ops.export_scene.gltf(
    filepath=OUT_PATH,
    export_format='GLB',
    export_yup=True,
    export_apply=True,
    export_normals=True,
    export_materials='EXPORT',
    export_animations=False,
)
print(f"EXPORTED GRITTY MILITARY C4 GLB: {OUT_PATH} ({os.path.getsize(OUT_PATH)/1024:.0f} KB)")

# Render close-up Blender preview so we visually approve the C4 right now!
world = bpy.data.worlds.new("Studio")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.08, 0.09, 0.11, 1.0)
world.node_tree.nodes["Background"].inputs[1].default_value = 1.2
bpy.context.scene.world = world

for nm, rot, en in [("Key", (0.7, 0.2, 0.4), 4.0), ("Rim", (0.9, -0.4, -2.2), 2.2)]:
    ld = bpy.data.lights.new(nm, type='SUN')
    ld.energy = en
    lo = bpy.data.objects.new(nm, ld)
    bpy.context.scene.collection.objects.link(lo)
    lo.rotation_euler = rot

cd = bpy.data.cameras.new("Cam")
co = bpy.data.objects.new("Cam", cd)
bpy.context.scene.collection.objects.link(co)
co.location = (0.14, -0.38, 0.08)
co.rotation_euler = (Vector((0.0, -0.04, 0.01)) - co.location).to_track_quat('-Z', 'Y').to_euler()
bpy.context.scene.camera = co
bpy.context.scene.render.engine = 'BLENDER_EEVEE'
bpy.context.scene.render.resolution_x = 800
bpy.context.scene.render.resolution_y = 600
bpy.context.scene.render.filepath = PREVIEW_PATH
bpy.ops.render.render(write_still=True)
