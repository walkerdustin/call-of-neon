import bpy
import bmesh
import math
import os
import shutil
from mathutils import Vector, Euler

CAND_DIR = r"C:\Users\du-wa\.t3\userdata\providers\antigravity\ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32\antigravity-acp\brain\e734e109-7911-49ff-b3a3-4c8fbb763b20\scratch\candidates"
OUT_DIR = os.path.abspath(os.path.join("public", "assets", "models"))
os.makedirs(OUT_DIR, exist_ok=True)
OUT_GLB = os.path.join(OUT_DIR, "nx7_rifle.glb")

# Also copy realistic 3D brass shell casing model!
shutil.copyfile(os.path.join(CAND_DIR, "enari_shell.glb"), os.path.join(OUT_DIR, "brass_shell.glb"))

bpy.ops.wm.read_factory_settings(use_empty=True)

def make_mat(name, base_color, metallic=0.0, roughness=0.5, emission=None, emission_strength=0.0, alpha=1.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emission is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
    return mat

MAT_OPTIC_BLACK = make_mat("OpticAnodized", (0.028, 0.030, 0.035), metallic=0.82, roughness=0.38)
MAT_OPTIC_STEEL = make_mat("OpticSteel",    (0.16, 0.17, 0.19),    metallic=0.90, roughness=0.30)
MAT_OPTIC_LENS  = make_mat("OpticLens",     (0.02, 0.08, 0.10),    metallic=0.0,  roughness=0.04, alpha=0.04)
MAT_PEQ_FDE     = make_mat("PeqFDE",        (0.18, 0.16, 0.13),    metallic=0.15, roughness=0.58)
MAT_NEON_RED    = make_mat("OpticLedRed",   (1.0, 0.12, 0.16),     metallic=0.0,  roughness=0.15, emission=(1.0, 0.12, 0.16), emission_strength=3.5)
MAT_NEON_CYAN   = make_mat("TacticalCyan",  (0.0, 0.85, 1.0),      metallic=0.0,  roughness=0.15, emission=(0.0, 0.85, 1.0), emission_strength=2.5)
MAT_AMMO_SCR    = make_mat("AmmoScreenMat", (0.02, 0.05, 0.08),    metallic=0.0,  roughness=0.15, emission=(0.0, 0.8, 1.0), emission_strength=1.4)
MAT_SLEEVE      = make_mat("OperatorSleeve",(0.05, 0.055, 0.062),  metallic=0.0,  roughness=0.92)
MAT_GLOVE       = make_mat("TacticalGlove", (0.04, 0.042, 0.046),  metallic=0.05, roughness=0.84)
MAT_KNUCKLE     = make_mat("KnuckleArmor",  (0.08, 0.085, 0.095),  metallic=0.30, roughness=0.50)

def new_empty(name, parent=None, loc=(0, 0, 0), rot=(0, 0, 0)):
    obj = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = rot
    if parent:
        obj.parent = parent
    return obj

def finalize_mesh(bm, name, mat, parent, loc=(0,0,0), rot=(0,0,0), bevel_w=0.0012, bevel_segs=2, edge_split=True):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel_w > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel_w, segments=bevel_segs, profile=0.5, affect='EDGES', clamp_overlap=True)
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            v = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (v.x * 5.0, v.y * 5.0)
            elif ax >= ay and ax >= az:
                loop[uv_layer].uv = (v.y * 5.0, v.z * 5.0)
            else:
                loop[uv_layer].uv = (v.x * 5.0, v.z * 5.0)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for p in mesh.polygons:
        p.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    obj.location = loc
    obj.rotation_euler = rot
    if parent:
        obj.parent = parent
    if edge_split:
        mod = obj.modifiers.new(name="EdgeSplit", type='EDGE_SPLIT')
        mod.split_angle = math.radians(34.0)
        mod.use_edge_angle = True
    return obj

def add_box(name, size, loc, mat, parent, rot=(0,0,0), bevel=0.0018, segs=2):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
    return finalize_mesh(bm, name, mat, parent, loc=loc, rot=rot, bevel_w=bevel, bevel_segs=segs)

def add_cyl(name, r1, r2, depth, segs, loc, mat, parent, rot=(0,0,0), bevel=0.0008):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth)
    return finalize_mesh(bm, name, mat, parent, loc=loc, rot=rot, bevel_w=bevel, bevel_segs=1)

# ================= 1. IMPORT REAL ARTIST-SCULPTED FN SCAR-H RIFLE =================
weapon_root = new_empty("WeaponRoot")

bpy.ops.import_scene.gltf(filepath=os.path.join(CAND_DIR, "coro_scar.glb"))
scar_objs = [o for o in bpy.data.objects if o.type == 'MESH']
scar = scar_objs[0]
scar.name = "ScarRifleBody"

# Orient SCAR: original muzzle is at -X, stock at +X, top rail at +Z.
# Rotate -90 deg around Z so muzzle points straight along +Y (which glTF Y-up exports as -Z forward!).
# Scale to real-world FN SCAR-L length ~0.86m (original X span is 0.998m -> scale 0.86)
scar.parent = weapon_root
scar.rotation_mode = 'XYZ'
scar.rotation_euler = (0.0, 0.0, -math.pi / 2.0)
scar.scale = (0.86, 0.86, 0.86)
# Shift slightly forward so upper receiver rail sits right around Y=0.02, Z=0.072
scar.location = (0.0, 0.04, 0.0)
bpy.context.view_layer.update()

# Measure exact transformed SCAR bounding box so optic, muzzle, eject & hands fit with millimeter precision!
bb = [scar.matrix_world @ Vector(v) for v in scar.bound_box]
min_v = Vector((min(v.x for v in bb), min(v.y for v in bb), min(v.z for v in bb)))
max_v = Vector((max(v.x for v in bb), max(v.y for v in bb), max(v.z for v in bb)))
print("ALIGNED SCAR BBOX:", tuple(round(x, 4) for x in min_v), "->", tuple(round(x, 4) for x in max_v))

# Measure exact top rail Z height AND exact X center near Y = 0.04 (above receiver!)
top_rail_z = -999.0
rail_xs = []
for v in scar.data.vertices:
    wv = scar.matrix_world @ v.co
    if -0.04 <= wv.y <= 0.14:
        if wv.z > top_rail_z:
            top_rail_z = wv.z
for v in scar.data.vertices:
    wv = scar.matrix_world @ v.co
    if -0.04 <= wv.y <= 0.14 and wv.z > top_rail_z - 0.008:
        rail_xs.append(wv.x)
rail_center_x = sum(rail_xs) / len(rail_xs) if rail_xs else 0.0
# Shift scar X so the top Picatinny rail is MATHEMATICALLY dead-center at X = 0.0!
scar.location.x -= rail_center_x
bpy.context.view_layer.update()
print("EXACT TOP RAIL Z:", round(top_rail_z, 4), "CENTERED X SHIFT:", round(-rail_center_x, 4))

# ================= 2. RAZOR-SLEEK CURVED BO4 ELO / COYOTE REFLEX SIGHT =================
# Mounted flush and dead-center on SCAR's flat top Picatinny rail!
optic_grp = new_empty("OpticGroup", weapon_root, loc=(0.0, 0.045, top_rail_z - 0.003))

# Ultra-sleek low-profile matte anodized Picatinny mount (no bulky rear blocks in ADS!)
add_box("OpticBase",      (0.024, 0.044, 0.006), (0, 0.004, 0.003), MAT_OPTIC_BLACK, optic_grp, bevel=0.001)
add_box("OpticDeck",      (0.036, 0.036, 0.004), (0, 0.006, 0.0075), MAT_OPTIC_BLACK, optic_grp, bevel=0.001)
add_cyl("OpticClampKnob", 0.0042, 0.0042, 0.006, 12, (-0.015, 0.002, 0.003), MAT_OPTIC_STEEL, optic_grp, rot=(0, math.pi/2, 0))
# Tiny low-profile micro-emitter recessed cleanly inside front deck
add_box("OpticWindage",   (0.0035, 0.006, 0.005), (0.0185, 0.004, 0.010), MAT_OPTIC_STEEL, optic_grp, bevel=0.0006)

# ULTRA-THIN CURVED ARCH HOOD (Trijicon RMR / BO4 Coyote Reflex — razor 2.0mm curved titanium rim!)
bm_arch = bmesh.new()
segs = 20
rx_out, rz_out = 0.0205, 0.0230
rx_in,  rz_in  = 0.0185, 0.0210
depth_y = 0.011
y0, y1 = -depth_y / 2 + 0.008, depth_y / 2 + 0.008
z_base = 0.0095

ring_verts = []
for i in range(segs + 1):
    # Smooth arch from right base (angle 0) over top (pi/2) to left base (pi)
    t = i / segs
    ang = t * math.pi
    # Slight squared-oval BO4 Coyote curve
    cx = math.cos(ang)
    sz = math.sin(ang)
    ox = math.copysign(abs(cx) ** 0.82, cx) * rx_out
    oz = z_base + (sz ** 0.78) * rz_out
    ix = math.copysign(abs(cx) ** 0.82, cx) * rx_in
    iz = z_base + (sz ** 0.78) * rz_in
    vo0 = bm_arch.verts.new((ox, y0, oz))
    vo1 = bm_arch.verts.new((ox, y1, oz))
    vi0 = bm_arch.verts.new((ix, y0, iz))
    vi1 = bm_arch.verts.new((ix, y1, iz))
    ring_verts.append((vo0, vo1, vi0, vi1))

for i in range(segs):
    a_o0, a_o1, a_i0, a_i1 = ring_verts[i]
    b_o0, b_o1, b_i0, b_i1 = ring_verts[i + 1]
    bm_arch.faces.new((a_o0, b_o0, b_o1, a_o1)) # Outer rim
    bm_arch.faces.new((a_i1, b_i1, b_i0, a_i0)) # Inner rim
    bm_arch.faces.new((a_i0, b_i0, b_o0, a_o0)) # Rear face
    bm_arch.faces.new((a_o1, b_o1, b_i1, a_i1)) # Front face
# Cap arch feet
bm_arch.faces.new((ring_verts[0][0], ring_verts[0][1], ring_verts[0][3], ring_verts[0][2]))
bm_arch.faces.new((ring_verts[-1][2], ring_verts[-1][3], ring_verts[-1][1], ring_verts[-1][0]))
finalize_mesh(bm_arch, "OpticCurvedArch", MAT_OPTIC_BLACK, optic_grp, bevel_w=0.0005, bevel_segs=1)

# Panoramic Curved-Window Optic Glass Quad (center at Z = z_base + 0.0115 inside OpticGroup!)
lens_z_center = z_base + 0.0115
bm_lens = bmesh.new()
lx, lz = 0.0185, 0.0115
v1 = bm_lens.verts.new((-lx, 0.008, lens_z_center - lz))
v2 = bm_lens.verts.new(( lx, 0.008, lens_z_center - lz))
v3 = bm_lens.verts.new(( lx, 0.008, lens_z_center + lz))
v4 = bm_lens.verts.new((-lx, 0.008, lens_z_center + lz))
f_lens = bm_lens.faces.new((v1, v2, v3, v4))
uv_lens = bm_lens.loops.layers.uv.verify()
for loop, uv in zip(f_lens.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
    loop[uv_lens].uv = uv
mesh_lens = bpy.data.meshes.new("OpticLens")
bm_lens.to_mesh(mesh_lens)
bm_lens.free()
obj_lens = bpy.data.objects.new("OpticLens", mesh_lens)
bpy.context.scene.collection.objects.link(obj_lens)
obj_lens.data.materials.append(MAT_OPTIC_LENS)
obj_lens.parent = optic_grp

# ================= 3. TACTICAL PEQ-15 LASER MODULE & ANIMATABLE CHARGING HANDLE =================
peq_grp = new_empty("LaserModule", weapon_root, loc=(0.032, 0.25, 0.035))
add_box("PeqBody", (0.020, 0.070, 0.022), (0, 0, 0), MAT_PEQ_FDE, peq_grp, bevel=0.0025)
add_cyl("PeqLens", 0.005, 0.005, 0.008, 12, (0.002, 0.036, 0.002), MAT_OPTIC_STEEL, peq_grp, rot=(math.pi/2, 0, 0))
add_cyl("PeqLed",  0.0025, 0.0025, 0.004, 10, (0.002, 0.040, 0.002), MAT_NEON_RED, peq_grp, rot=(math.pi/2, 0, 0))

# Subtle diegetic rear-facing ammo OLED tucked flush along the lower-left receiver flank (visible in hipfire, invisible in ADS!)
ammo_pod = new_empty("AmmoCounterPod", weapon_root, loc=(-0.030, -0.045, top_rail_z - 0.044), rot=(0.0, 0.0, 0.14))
add_box("AmmoBezel", (0.022, 0.012, 0.016), (0, 0, 0), MAT_OPTIC_BLACK, ammo_pod, bevel=0.0012)
bm_scr = bmesh.new()
vs = [
    bm_scr.verts.new((-0.009, -0.007, -0.0058)),
    bm_scr.verts.new(( 0.009, -0.007, -0.0058)),
    bm_scr.verts.new(( 0.009, -0.007,  0.0058)),
    bm_scr.verts.new((-0.009, -0.007,  0.0058)),
]
fs = bm_scr.faces.new(vs)
uv_s = bm_scr.loops.layers.uv.verify()
for loop, uv in zip(fs.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
    loop[uv_s].uv = uv
m_scr = bpy.data.meshes.new("AmmoScreen")
bm_scr.to_mesh(m_scr)
bm_scr.free()
o_scr = bpy.data.objects.new("AmmoScreen", m_scr)
bpy.context.scene.collection.objects.link(o_scr)
o_scr.data.materials.append(MAT_AMMO_SCR)
o_scr.parent = ammo_pod

# Exact Muzzle & Ejection Port Anchors aligned to SCAR barrel!
new_empty("MuzzlePoint", weapon_root, loc=(0.0, max_v.y + 0.015, 0.068))
new_empty("EjectPoint",  weapon_root, loc=(0.034, 0.075, 0.072))

# ================= 4. SLEEK ANATOMICAL BLACK OPS TACTICAL HANDS & SLEEVES =================
# Right Hand gripping SCAR pistol grip
right_arm = new_empty("RightArm", weapon_root, loc=(0.0, -0.078, -0.052))
add_box("R_Palm", (0.042, 0.052, 0.056), (0.012, -0.006, -0.004), MAT_GLOVE, right_arm, rot=(0.32, 0, -0.10), bevel=0.008, segs=2)
add_box("R_Knuckle", (0.010, 0.038, 0.038), (0.030, 0.004, 0.0), MAT_KNUCKLE, right_arm, rot=(0.32, 0, -0.10), bevel=0.003)
for idx, fz in enumerate((0.012, -0.005, -0.022)):
    add_box(f"R_Finger_{idx}", (0.038, 0.019, 0.012), (0.002, 0.018, fz), MAT_GLOVE, right_arm, rot=(0.30, 0, 0.14), bevel=0.004, segs=2)
add_box("R_TriggerFinger", (0.012, 0.044, 0.011), (0.017, 0.030, 0.027), MAT_GLOVE, right_arm, rot=(0.05, 0, 0.22), bevel=0.003)
add_box("R_Forearm", (0.062, 0.34, 0.060), (0.088, -0.21, -0.095), MAT_SLEEVE, right_arm, rot=(0.32, 0.0, -0.34), bevel=0.016, segs=2)

# Left Hand wrapped tightly & flush onto the SCAR lower rail/handguard with seamless connected forearm!
left_arm = new_empty("LeftArm", weapon_root, loc=(-0.008, 0.225, 0.046))
add_box("L_Palm", (0.040, 0.068, 0.028), (-0.018, 0.004, -0.014), MAT_GLOVE, left_arm, rot=(0.08, 0.35, 0.12), bevel=0.007, segs=2)
add_box("L_Knuckle", (0.034, 0.044, 0.009), (-0.022, 0.010, -0.025), MAT_KNUCKLE, left_arm, rot=(0.08, 0.35, 0.12), bevel=0.003)
for idx, fy in enumerate((0.026, 0.010, -0.006, -0.020)):
    add_box(f"L_Finger_{idx}", (0.036, 0.012, 0.012), (0.010, fy, -0.006), MAT_GLOVE, left_arm, rot=(0.06, -0.25, 0.06), bevel=0.004, segs=2)
add_box("L_Thumb", (0.014, 0.044, 0.013), (-0.024, 0.014, 0.015), MAT_GLOVE, left_arm, rot=(-0.10, 0.12, -0.15), bevel=0.004)
# Connected wrist & sleeve extending smoothly back-down-left from L_Palm to operator shoulder!
add_box("L_Wrist",   (0.044, 0.090, 0.036), (-0.036, -0.042, -0.024), MAT_GLOVE,  left_arm, rot=(-0.22, 0.10, 0.36), bevel=0.008, segs=2)
add_box("L_Forearm", (0.058, 0.34,  0.052), (-0.102, -0.215, -0.072), MAT_SLEEVE, left_arm, rot=(-0.24, 0.10, 0.38), bevel=0.015, segs=2)

# Export final AAA Hero SCAR GLB!
bpy.ops.export_scene.gltf(
    filepath=OUT_GLB,
    export_format='GLB',
    export_yup=True,
    export_apply=True,
    export_normals=True,
    export_materials='EXPORT',
)
print("SUCCESSFULLY BUILT HERO SCAR-H + CURVED REFLEX SIGHT:", OUT_GLB)
