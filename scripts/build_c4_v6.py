import bpy
import bmesh
import math
import os

OUT_PATH = os.path.abspath(os.path.join("public", "assets", "models", "c4_charge.glb"))
bpy.ops.wm.read_factory_settings(use_empty=True)

def make_mat(name, col, met=0.1, rough=0.7, em=None, em_s=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*col, 1.0)
    bsdf.inputs["Metallic"].default_value = met
    bsdf.inputs["Roughness"].default_value = rough
    if em:
        bsdf.inputs["Emission Color"].default_value = (*em, 1.0)
        bsdf.inputs["Emission Strength"].default_value = em_s
    return m

mat_pack = make_mat("C4OlivePack", (0.19, 0.21, 0.14), met=0.04, rough=0.78)
mat_tape = make_mat("C4DuctTape", (0.07, 0.075, 0.08), met=0.08, rough=0.52)
mat_case = make_mat("C4DetonatorBody", (0.04, 0.045, 0.05), met=0.65, rough=0.38)
mat_metal = make_mat("C4Metal", (0.45, 0.48, 0.52), met=0.92, rough=0.25)
mat_screen = make_mat("C4LcdScreen", (0.06, 0.28, 0.12), met=0.0, rough=0.2, em=(0.12, 0.85, 0.30), em_s=2.4)
mat_led = make_mat("C4ArmedLed", (1.0, 0.08, 0.08), met=0.0, rough=0.15, em=(1.0, 0.08, 0.08), em_s=10.0)
mat_wire_r = make_mat("C4WireRed", (0.72, 0.08, 0.08), met=0.05, rough=0.45)
mat_wire_y = make_mat("C4WireYellow", (0.85, 0.65, 0.06), met=0.05, rough=0.45)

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

def add_cyl(name, r, h, loc, rot=(0,0,0), mat=mat_metal):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=16, radius1=r, radius2=r, depth=h)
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

# Dual-brick military M112 C4 breaching satchel (back sits at Y=0, front face extends toward -Y -> in glTF +Z faces player!)
add_box("C4BrickL", (0.11, 0.052, 0.21), (-0.062, -0.028, 0.0), bevel=0.008, mat=mat_pack)
add_box("C4BrickR", (0.11, 0.052, 0.21), ( 0.062, -0.028, 0.0), bevel=0.008, mat=mat_pack)
# Heavy black tactical rigging tape straps binding both bricks
add_box("TapeTop", (0.242, 0.058, 0.032), (0.0, -0.028,  0.062), bevel=0.003, mat=mat_tape)
add_box("TapeBot", (0.242, 0.058, 0.032), (0.0, -0.028, -0.062), bevel=0.003, mat=mat_tape)

# Central Digital RF Detonator Module mounted on front face
add_box("DetModule", (0.095, 0.026, 0.115), (0.0, -0.062, 0.008), bevel=0.003, mat=mat_case)
add_box("DetScreen", (0.064, 0.006, 0.036), (0.0, -0.075, 0.036), bevel=0.001, mat=mat_screen)
# Blinking Armed Crimson LED (named C4Led so Three.js blinks it faster & faster before detonation!)
add_cyl("C4Led", 0.010, 0.010, (0.026, -0.076, -0.016), rot=(math.pi/2, 0, 0), mat=mat_led)
# Keypad micro-buttons
for r in range(2):
    for c in range(3):
        add_box(f"Key_{r}_{c}", (0.012, 0.005, 0.010), (-0.024 + c * 0.018, -0.076, -0.008 - r * 0.018), bevel=0.001, mat=mat_metal)
# Stubby RF antenna & blasting cap wires
add_cyl("Antenna", 0.004, 0.095, (-0.034, -0.062, 0.105), rot=(0, 0, 0), mat=mat_case)
add_cyl("CapL", 0.006, 0.042, (-0.065, -0.048, 0.088), rot=(0, 0.35, 0), mat=mat_wire_r)
add_cyl("CapR", 0.006, 0.042, ( 0.065, -0.048, 0.088), rot=(0, -0.35, 0), mat=mat_wire_y)

bpy.ops.export_scene.gltf(
    filepath=OUT_PATH,
    export_format='GLB',
    export_yup=True,
    export_normals=True,
    export_materials='EXPORT',
    export_animations=False,
)
print(f"EXPORTED 3D C4 BREACHING CHARGE: {OUT_PATH} ({os.path.getsize(OUT_PATH)/1024:.0f} KB)")
