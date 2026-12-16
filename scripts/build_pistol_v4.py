import bpy
import bmesh
import math
import os
from mathutils import Vector, Matrix

OUT_PATH = os.path.abspath(os.path.join("public", "assets", "models", "strife_pistol.glb"))
M4_PATH = os.path.abspath(os.path.join("public", "assets", "models", "m4_fps.glb"))
PREVIEW_34 = r"C:\Users\du-wa\.t3\userdata\providers\antigravity\ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32\antigravity-acp\brain\e734e109-7911-49ff-b3a3-4c8fbb763b20\scratch\pistol_v5_34.png"
PREVIEW_ADS = r"C:\Users\du-wa\.t3\userdata\providers\antigravity\ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32\antigravity-acp\brain\e734e109-7911-49ff-b3a3-4c8fbb763b20\scratch\pistol_v5_ads.png"

bpy.ops.wm.read_factory_settings(use_empty=True)

# 1. Import M4 GLB purely to grab the exact 2K fingerless tactical gloved RIGHT hand + forearm!
bpy.ops.import_scene.gltf(filepath=M4_PATH)
arm = [o for o in bpy.data.objects if o.type == 'ARMATURE'][0]
for o in list(bpy.data.objects):
    if o.type == 'MESH':
        mat_names = {m.name for m in o.data.materials if m}
        if 'Hand_D' not in mat_names and 'Glove_D' not in mat_names:
            bpy.data.objects.remove(o, do_unlink=True)

arm.animation_data.action = bpy.data.actions['Draw']
bpy.context.scene.frame_set(24)
bpy.context.view_layer.update()

rh_pb = arm.pose.bones['RightHand_05']
rh_mid_b = next((b for b in arm.pose.bones if 'righthandmiddle1' in b.name.lower()), rh_pb)
rh_idx_b = next((b for b in arm.pose.bones if 'righthandindex1' in b.name.lower()), rh_pb)
grip_ref = ((arm.matrix_world @ rh_mid_b.head) + (arm.matrix_world @ rh_idx_b.head)) * 0.5

# Bake ONLY right hand & forearm cleanly (trimming left arm completely so nothing ever clips!)
hand_meshes = [o for o in bpy.data.objects if o.type == 'MESH']
deps = bpy.context.evaluated_depsgraph_get()
baked_hand_objs = []
for ho in hand_meshes:
    left_vg_indices = {vg.index for vg in ho.vertex_groups if 'left' in vg.name.lower()}
    left_vert_ids = set()
    for v in ho.data.vertices:
        lw = sum(g.weight for g in v.groups if g.group in left_vg_indices)
        if lw > 0.35:
            left_vert_ids.add(v.index)

    ev = ho.evaluated_get(deps)
    me = bpy.data.meshes.new_from_object(ev)
    bm_h = bmesh.new()
    bm_h.from_mesh(me)
    bm_h.verts.ensure_lookup_table()
    to_del = [bm_h.verts[i] for i in left_vert_ids if i < len(bm_h.verts)]
    if to_del:
        bmesh.ops.delete(bm_h, geom=to_del, context='VERTS')
    bm_h.to_mesh(me)
    bm_h.free()

    new_o = bpy.data.objects.new(ho.name + "_Pistol", me)
    bpy.context.scene.collection.objects.link(new_o)
    new_o.matrix_world = ho.matrix_world.copy()
    baked_hand_objs.append(new_o)

for o in hand_meshes:
    bpy.data.objects.remove(o, do_unlink=True)
bpy.data.objects.remove(arm, do_unlink=True)
for a in list(bpy.data.actions):
    bpy.data.actions.remove(a, do_unlink=True)

pistol_root = bpy.data.objects.new("PistolRoot", None)
bpy.context.scene.collection.objects.link(pistol_root)

# Pitch wrist slightly downward (-8 deg) so forearm stays sleek & low in ADS (never blocking sight picture!)
rot_z_180 = Matrix.Rotation(math.pi, 4, 'Z')
tilt_down = Matrix.Rotation(math.radians(-6.5), 4, 'X')
for ho in baked_hand_objs:
    mat = Matrix.Translation(Vector((0.006, -0.022, -0.032))) @ tilt_down @ rot_z_180 @ Matrix.Translation(-grip_ref) @ ho.matrix_world
    ho.matrix_world = mat
    bpy.context.view_layer.update()
    ho.parent = pistol_root

# ==================== HIGH-POLY SCULPTED AAA TACTICAL SIDEARM (STRIFE-9 / SIG M17 / TTI COMBAT MASTER STYLE) ====================
def make_mat(name, base_col, metallic=0.8, roughness=0.32, emissive=None, emissive_str=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_col, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emissive:
        bsdf.inputs["Emission Color"].default_value = (*emissive, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emissive_str
    return m

mat_slide = make_mat("PistolSlideSteel", (0.14, 0.15, 0.17), metallic=0.86, roughness=0.28)
mat_slide_cut = make_mat("PistolSlideDark", (0.045, 0.048, 0.054), metallic=0.82, roughness=0.38)
mat_frame = make_mat("PistolPolymer", (0.068, 0.065, 0.060), metallic=0.06, roughness=0.64)  # Tactical dark slate-FDE polymer!
mat_grip = make_mat("PistolStipple", (0.032, 0.033, 0.035), metallic=0.04, roughness=0.85)
mat_barrel = make_mat("PistolBarrelBronze", (0.64, 0.48, 0.24), metallic=0.95, roughness=0.22) # TiN Bronze match barrel!
mat_dark = make_mat("PistolDarkMetal", (0.035, 0.038, 0.042), metallic=0.82, roughness=0.36)
mat_lens = make_mat("PistolLightLens", (0.62, 0.72, 0.80), metallic=0.1, roughness=0.08, emissive=(0.85, 0.90, 1.0), emissive_str=0.45)
mat_tritium = make_mat("PistolTritiumGreen", (0.14, 1.0, 0.36), metallic=0.0, roughness=0.18, emissive=(0.14, 1.0, 0.36), emissive_str=5.5)

def create_swept_profile(name, profile_xz, y_stops, mat, parent, bevel=0.0012):
    """Build smooth contoured gun geometry by sweeping a 2D (X, Z) cross-section along Y with optional scale/offset per stop!"""
    bm = bmesh.new()
    rings = []
    for y_val, sx, sz, dz in y_stops:
        ring = [bm.verts.new((px * sx, y_val, pz * sz + dz)) for (px, pz) in profile_xz]
        rings.append(ring)
    n = len(profile_xz)
    # Connect consecutive rings
    for r_i in range(len(rings) - 1):
        r0, r1 = rings[r_i], rings[r_i + 1]
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
    # Cap front & back
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    es = obj.modifiers.new(name="EdgeSplit", type='EDGE_SPLIT')
    es.split_angle = math.radians(38.0)
    obj.parent = parent
    return obj

def add_cyl(name, r1, r2, depth, loc, rot=(0,0,0), segs=24, mat=mat_barrel, parent=pistol_root):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = rot
    obj.data.materials.append(mat)
    es = obj.modifiers.new(name="EdgeSplit", type='EDGE_SPLIT')
    es.split_angle = math.radians(35.0)
    obj.parent = parent
    return obj

def add_box(name, size, loc, rot=(0,0,0), bevel=0.0014, mat=mat_frame, parent=pistol_root):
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
    for p in me.polygons:
        p.use_smooth = True
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = rot
    obj.data.materials.append(mat)
    es = obj.modifiers.new(name="EdgeSplit", type='EDGE_SPLIT')
    es.split_angle = math.radians(34.0)
    obj.parent = parent
    return obj

# ==================== 1. SCULPTED POLYMER FRAME + ERGONOMIC CURVED GRIP + SUREFIRE X300 TACTICAL LIGHT ====================
frame_grp = bpy.data.objects.new("PistolFrame", None)
bpy.context.scene.collection.objects.link(frame_grp)
frame_grp.parent = pistol_root

# Sleek contoured dustcover / upper frame rail (beveled octagonal lower profile!)
frame_prof = [
    (-0.0135, 0.022), (-0.0145, 0.012), (-0.0115, 0.002),
    ( 0.0115, 0.002), ( 0.0145, 0.012), ( 0.0135, 0.022)
]
create_swept_profile("FrameRail", frame_prof, [
    (-0.052, 0.86, 0.90, 0.002),  # Sleek beavertail rear
    (-0.036, 1.00, 1.00, 0.000),
    ( 0.065, 1.00, 1.00, 0.000),
    ( 0.140, 0.96, 0.96, 0.001),
    ( 0.150, 0.85, 0.80, 0.004),  # Angled nose chamfer
], mat_frame, frame_grp, bevel=0.0010)

# Sculpted Rounded Ergonomic Grip (swept downward along 18-deg angle with subtle palm swell!)
grip_prof = [
    (-0.013, -0.020), (-0.0155, -0.006), (-0.015, 0.014), (-0.010, 0.023),
    ( 0.010,  0.023), ( 0.015,  0.014), ( 0.0155, -0.006), ( 0.013, -0.020)
]
bm_g = bmesh.new()
g_rings = []
grip_stops = [
    (0.012, -0.020, 0.92, 0.96),
    (-0.010, -0.026, 0.96, 0.98),
    (-0.038, -0.035, 1.04, 1.02), # Ergonomic palm swell!
    (-0.068, -0.044, 1.00, 0.98),
    (-0.092, -0.051, 1.02, 1.00),
]
for z_v, y_c, sx, sy in grip_stops:
    ring = [bm_g.verts.new((px * sx, y_c + py * sy, z_v)) for (px, py) in grip_prof]
    g_rings.append(ring)
n_gp = len(grip_prof)
for ri in range(len(g_rings) - 1):
    r0, r1 = g_rings[ri], g_rings[ri + 1]
    for i in range(n_gp):
        j = (i + 1) % n_gp
        bm_g.faces.new((r0[i], r0[j], r1[j], r1[i]))
bm_g.faces.new(g_rings[0])
bm_g.faces.new(list(reversed(g_rings[-1])))
bmesh.ops.recalc_face_normals(bm_g, faces=bm_g.faces[:])
bmesh.ops.bevel(bm_g, geom=bm_g.edges[:], offset=0.0016, segments=2, affect='EDGES', clamp_overlap=True)
me_g = bpy.data.meshes.new("ErgonomicGrip")
bm_g.to_mesh(me_g)
bm_g.free()
for p in me_g.polygons: p.use_smooth = True
o_g = bpy.data.objects.new("ErgonomicGrip", me_g)
bpy.context.scene.collection.objects.link(o_g)
o_g.data.materials.append(mat_frame)
o_g.parent = frame_grp

# Textured stippled grip panels & flared anodized combat magwell!
add_box("GripStipple", (0.0315, 0.032, 0.068), (0.0, -0.034, -0.044), rot=(math.radians(-17.5), 0, 0), bevel=0.004, mat=mat_grip, parent=frame_grp)
add_box("CombatMagwell", (0.036, 0.056, 0.011), (0.0, -0.052, -0.094), rot=(math.radians(-17.5), 0, 0), bevel=0.0028, mat=mat_dark, parent=frame_grp)

# Undercut Trigger Guard + Flat-Faced Tactical Trigger + Controls
add_box("TGBottom", (0.012, 0.054, 0.0062), (0.0, 0.024, -0.024), bevel=0.0008, mat=mat_frame, parent=frame_grp)
add_box("TGFront", (0.012, 0.0068, 0.031), (0.0, 0.050, -0.009), rot=(math.radians(12), 0, 0), bevel=0.0008, mat=mat_frame, parent=frame_grp)
add_box("FlatTrigger", (0.0065, 0.0055, 0.023), (0.0, 0.021, -0.006), rot=(math.radians(-14), 0, 0), bevel=0.0012, mat=mat_barrel, parent=frame_grp)
add_box("SlideRelease", (0.0038, 0.024, 0.0065), (-0.0152, 0.010, 0.021), bevel=0.0012, mat=mat_dark, parent=frame_grp)
add_box("TakedownLever", (0.0045, 0.014, 0.0075), (-0.0150, 0.056, 0.014), bevel=0.0012, mat=mat_dark, parent=frame_grp)
add_box("MagRelease", (0.0055, 0.010, 0.009), (-0.0155, -0.004, -0.006), bevel=0.0015, mat=mat_dark, parent=frame_grp)

# Compact SureFire X300-Style Underbarrel Tactical Weapon Light (instantly makes silhouette scream Black Ops 4!)
add_box("TacLightMount", (0.025, 0.056, 0.014), (0.0, 0.114, -0.004), bevel=0.0022, mat=mat_dark, parent=frame_grp)
add_cyl("TacLightBezel", 0.0125, 0.0132, 0.068, (0.0, 0.128, -0.012), rot=(math.pi / 2, 0, 0), segs=24, mat=mat_dark, parent=frame_grp)
add_cyl("TacLightLens", 0.0105, 0.0105, 0.003, (0.0, 0.162, -0.012), rot=(math.pi / 2, 0, 0), segs=20, mat=mat_lens, parent=frame_grp)
add_box("TacLightSwitchL", (0.005, 0.016, 0.010), (-0.012, 0.092, -0.009), bevel=0.0010, mat=mat_slide_cut, parent=frame_grp)
add_box("TacLightSwitchR", (0.005, 0.016, 0.010), ( 0.012, 0.092, -0.009), bevel=0.0010, mat=mat_slide_cut, parent=frame_grp)

# ==================== 2. REMOVABLE EXTENDED TACTICAL MAGAZINE ====================
mag_grp = bpy.data.objects.new("PistolMagazine", None)
bpy.context.scene.collection.objects.link(mag_grp)
mag_grp.parent = pistol_root
add_box("MagTube", (0.021, 0.035, 0.105), (0.0, -0.036, -0.050), rot=(math.radians(-17.5), 0, 0), bevel=0.002, mat=mat_dark, parent=mag_grp)
add_box("MagExtendedPad", (0.032, 0.052, 0.016), (0.0, -0.056, -0.104), rot=(math.radians(-17.5), 0, 0), bevel=0.003, mat=mat_barrel, parent=mag_grp)

# ==================== 3. FLUTED TiN BRONZE MATCH BARREL + CHAMBER HOOD ====================
add_cyl("MatchBarrel", 0.0080, 0.0080, 0.156, (0.0, 0.082, 0.0365), rot=(math.pi / 2, 0, 0), segs=24, mat=mat_barrel, parent=frame_grp)
add_cyl("BarrelMuzzleCrown", 0.0050, 0.0050, 0.012, (0.0, 0.158, 0.0365), rot=(math.pi / 2, 0, 0), segs=20, mat=mat_dark, parent=frame_grp)
add_box("BronzeChamberHood", (0.0185, 0.044, 0.0175), (0.0, 0.040, 0.0385), bevel=0.0018, mat=mat_barrel, parent=frame_grp)
add_cyl("GuideRod", 0.0044, 0.0044, 0.085, (0.0, 0.108, 0.021), rot=(math.pi / 2, 0, 0), segs=16, mat=mat_dark, parent=frame_grp)

# ==================== 4. CONTOURED OCTAGONAL BEVELED MACHINED STEEL SLIDE ====================
slide_grp = bpy.data.objects.new("PistolSlide", None)
bpy.context.scene.collection.objects.link(slide_grp)
slide_grp.parent = pistol_root

# Sleek 8-point chamfered combat slide cross-section (tapered upper shoulders — NOT a brick!)
slide_prof = [
    (-0.0142, 0.0225), (-0.0142, 0.0405), (-0.0092, 0.0505),
    ( 0.0092, 0.0505), ( 0.0142, 0.0405), ( 0.0142, 0.0225)
]
# Rear section of slide (behind ejection port)
create_swept_profile("SlideRearSculpt", slide_prof, [
    (-0.052, 0.94, 0.98, 0.000),
    (-0.046, 1.00, 1.00, 0.000),
    ( 0.018, 1.00, 1.00, 0.000),
], mat_slide, slide_grp, bevel=0.0009)

# Front section of slide (ahead of ejection port, sleek tapered bullnose!)
create_swept_profile("SlideFrontSculpt", slide_prof, [
    ( 0.062, 1.00, 1.00, 0.000),
    ( 0.144, 1.00, 1.00, 0.000),
    ( 0.156, 0.88, 0.96, 0.001),  # Sleek tapered muzzle bullnose!
], mat_slide, slide_grp, bevel=0.0009)

# Left bridge across ejection port (open right side showcases the gleaming Bronze TiN Chamber Hood!)
left_bridge_prof = [
    (-0.0142, 0.0225), (-0.0142, 0.0405), (-0.0092, 0.0505),
    (-0.0020, 0.0505), (-0.0020, 0.0225)
]
create_swept_profile("SlidePortBridge", left_bridge_prof, [
    ( 0.017, 1.0, 1.0, 0.0),
    ( 0.063, 1.0, 1.0, 0.0),
], mat_slide, slide_grp, bevel=0.0006)

# Rear striker cover plate + extractor detail
add_box("SlideBackplate", (0.020, 0.004, 0.021), (0.0, -0.0518, 0.036), bevel=0.0010, mat=mat_slide_cut, parent=slide_grp)
add_box("ExtractorClaw", (0.0025, 0.024, 0.0055), (0.0140, 0.006, 0.038), bevel=0.0006, mat=mat_dark, parent=slide_grp)

# Deep Aggressive Angled Slide Serrations (Rear 6 + Front 5)
for i in range(6):
    add_box(f"SerrR_{i}", (0.0294, 0.0024, 0.0165), (0.0, -0.042 + i * 0.0062, 0.0335), rot=(math.radians(-14), 0, 0), bevel=0.0004, mat=mat_slide_cut, parent=slide_grp)
for i in range(5):
    add_box(f"SerrF_{i}", (0.0294, 0.0024, 0.0155), (0.0, 0.106 + i * 0.0062, 0.0335), rot=(math.radians(-14), 0, 0), bevel=0.0004, mat=mat_slide_cut, parent=slide_grp)

# ==================== 5. SLEEK RAMPED 3-DOT GREEN TRITIUM COMBAT IRON SIGHTS ====================
SIGHT_Z = 0.0505
add_box("RearDovetail", (0.0195, 0.012, 0.0028), (0.0, -0.040, SIGHT_Z + 0.0012), bevel=0.0005, mat=mat_dark, parent=slide_grp)
# Wide crisp combat U-notch (clean unobstructed center channel for the front blade!)
add_box("RearBladeL", (0.0058, 0.0105, 0.0076), (-0.0068, -0.040, SIGHT_Z + 0.0054), bevel=0.0008, mat=mat_dark, parent=slide_grp)
add_box("RearBladeR", (0.0058, 0.0105, 0.0076), ( 0.0068, -0.040, SIGHT_Z + 0.0054), bevel=0.0008, mat=mat_dark, parent=slide_grp)
add_cyl("TritiumRearL", 0.00125, 0.00125, 0.0016, (-0.0068, -0.0454, SIGHT_Z + 0.0064), rot=(math.pi / 2, 0, 0), segs=14, mat=mat_tritium, parent=slide_grp)
add_cyl("TritiumRearR", 0.00125, 0.00125, 0.0016, ( 0.0068, -0.0454, SIGHT_Z + 0.0064), rot=(math.pi / 2, 0, 0), segs=14, mat=mat_tritium, parent=slide_grp)

# Ramped Front Blade + Bright Center Green Tritium Dot
add_box("FrontBlade", (0.0032, 0.013, 0.0086), (0.0, 0.143, SIGHT_Z + 0.0052), bevel=0.0006, mat=mat_dark, parent=slide_grp)
add_cyl("TritiumFront", 0.00145, 0.00145, 0.0016, (0.0, 0.1362, SIGHT_Z + 0.0064), rot=(math.pi / 2, 0, 0), segs=14, mat=mat_tritium, parent=slide_grp)

# Exact Anchors
sight_anchor = bpy.data.objects.new("IronSightAnchor", None)
bpy.context.scene.collection.objects.link(sight_anchor)
sight_anchor.location = (0.0, -0.040, SIGHT_Z + 0.0064)
sight_anchor.parent = pistol_root

muzzle_anchor = bpy.data.objects.new("PistolMuzzleAnchor", None)
bpy.context.scene.collection.objects.link(muzzle_anchor)
muzzle_anchor.location = (0.0, 0.164, 0.0365)
muzzle_anchor.parent = pistol_root

eject_anchor = bpy.data.objects.new("PistolEjectAnchor", None)
bpy.context.scene.collection.objects.link(eject_anchor)
eject_anchor.location = (0.016, 0.040, 0.043)
eject_anchor.parent = pistol_root

bpy.ops.export_scene.gltf(
    filepath=OUT_PATH,
    export_format='GLB',
    export_yup=True,
    export_apply=True,
    export_normals=True,
    export_materials='EXPORT',
    export_animations=False,
)
print(f"EXPORTED SCULPTED AAA STRIFE-9 GLB: {OUT_PATH} ({os.path.getsize(OUT_PATH)/1024:.0f} KB)")

# Studio previews (both 3/4 and ADS!)
world = bpy.data.worlds.new("Studio")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.14, 0.16, 0.19, 1.0)
world.node_tree.nodes["Background"].inputs[1].default_value = 1.6
bpy.context.scene.world = world

for name, rot, en in [("Key", (0.7, 0.3, -0.6), 4.0), ("Rim", (0.9, -0.5, 2.4), 2.5)]:
    ld = bpy.data.lights.new(name, type='SUN')
    ld.energy = en
    lo = bpy.data.objects.new(name, ld)
    bpy.context.scene.collection.objects.link(lo)
    lo.rotation_euler = rot

cam_data = bpy.data.cameras.new("PreviewCam")
cam_data.lens = 45
cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
bpy.context.scene.collection.objects.link(cam_obj)
bpy.context.scene.camera = cam_obj
bpy.context.scene.render.engine = 'BLENDER_EEVEE'
bpy.context.scene.render.resolution_x = 960
bpy.context.scene.render.resolution_y = 540

# 1. 3/4 Hero Side View (right side showing Bronze TiN chamber hood, SureFire X300 light, contoured grip & gloved hand!)
cam_obj.location = (0.20, 0.24, 0.11)
cam_obj.rotation_euler = (Vector((0.0, 0.04, 0.015)) - cam_obj.location).to_track_quat('-Z', 'Y').to_euler()
bpy.context.scene.render.filepath = PREVIEW_34
bpy.ops.render.render(write_still=True)

# 2. ADS Iron-Sight View (straight down the 3 glowing green tritium dots!)
cam_obj.location = (0.0, -0.29, SIGHT_Z + 0.0064)
cam_obj.rotation_euler = (Vector((0.0, 0.15, SIGHT_Z + 0.0064)) - cam_obj.location).to_track_quat('-Z', 'Y').to_euler()
bpy.context.scene.render.filepath = PREVIEW_ADS
bpy.ops.render.render(write_still=True)
print("RENDERED BOTH PISTOL PREVIEWS!")
