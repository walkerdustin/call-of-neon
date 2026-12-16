import bpy
import bmesh
import math
import os
from mathutils import Vector, Euler, Matrix

OUT_PATH = os.path.abspath(os.path.join("public", "assets", "models", "strife_pistol.glb"))
M4_PATH = os.path.abspath(os.path.join("public", "assets", "models", "m4_fps.glb"))
PREVIEW_PATH = r"C:\Users\du-wa\.t3\userdata\providers\antigravity\ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32\antigravity-acp\brain\e734e109-7911-49ff-b3a3-4c8fbb763b20\scratch\pistol_preview.png"

bpy.ops.wm.read_factory_settings(use_empty=True)

# 1. Import M4 GLB purely to grab the exact 2K fingerless tactical gloved hands + forearm rig!
bpy.ops.import_scene.gltf(filepath=M4_PATH)

arm = [o for o in bpy.data.objects if o.type == 'ARMATURE'][0]
# Delete rifle meshes (keep ONLY the 2K gloved hand/forearm meshes carrying Hand_D / Glove_D!)
for o in list(bpy.data.objects):
    if o.type == 'MESH':
        mat_names = {m.name for m in o.data.materials if m}
        if 'Hand_D' not in mat_names and 'Glove_D' not in mat_names:
            bpy.data.objects.remove(o, do_unlink=True)

# Pose armature at ready frame of Draw (Right hand is ALREADY in exact tactical pistol-grip trigger pose!)
arm.animation_data.action = bpy.data.actions['Draw']
bpy.context.scene.frame_set(24)
bpy.context.view_layer.update()

# Tuck Left arm slightly closer to Right hand for a clean two-handed tactical pistol support stance!
# Check world positions of RightHand_05 and LeftHand_028 first so pistol sits snugly in RightHand_05!
rh_pb = arm.pose.bones['RightHand_05']
lh_pb = arm.pose.bones['LeftHand_028']
la_pb = arm.pose.bones['LeftArm_026']
lf_pb = arm.pose.bones['LeftForeArm_027']

# Bring Left arm & forearm snugly inward/back to cup the pistol grip in a clean two-handed combat stance!
la_pb.rotation_mode = 'XYZ'
lf_pb.rotation_mode = 'XYZ'
lh_pb.rotation_mode = 'XYZ'
la_pb.rotation_euler.x += 0.22
la_pb.rotation_euler.z -= 0.42
lf_pb.rotation_euler.z -= 0.36
lf_pb.rotation_euler.y += 0.28
lh_pb.rotation_euler.y += 0.32
bpy.context.view_layer.update()

# Measure right-hand finger palm center dynamically so pistol grip seats RIGHT inside the curled right palm!
rh_mid_b = next((b for b in arm.pose.bones if 'righthandmiddle1' in b.name.lower()), rh_pb)
rh_idx_b = next((b for b in arm.pose.bones if 'righthandindex1' in b.name.lower()), rh_pb)
rh_mid = arm.matrix_world @ rh_mid_b.head
rh_idx = arm.matrix_world @ rh_idx_b.head
rh_pos = (rh_mid + rh_idx) * 0.5
cam_pos = arm.matrix_world @ arm.pose.bones['FPS_Camera_j_01'].head
print("RightPalm world:", tuple(round(v, 4) for v in rh_pos), "| LeftHand world:", tuple(round(v, 4) for v in (arm.matrix_world @ lh_pb.head)))

# Freeze the posed 2K gloved RIGHT hand + forearm cleanly (strip LeftArm/LeftHand vertices so no offscreen arm ever clips!)
hand_meshes = [o for o in bpy.data.objects if o.type == 'MESH']
deps = bpy.context.evaluated_depsgraph_get()
baked_hand_objs = []
for ho in hand_meshes:
    # Identify vertices dominated by Left* bones before baking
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

# Remove armature & original skinned meshes + actions
for o in hand_meshes:
    bpy.data.objects.remove(o, do_unlink=True)
bpy.data.objects.remove(arm, do_unlink=True)
for a in list(bpy.data.actions):
    bpy.data.actions.remove(a, do_unlink=True)

# Create PistolRoot centered right at RightHand grip position, facing -Y in Blender (= +Z in glTF, rotated PI in Three.js -> -Z forward!)
# Wait: in m4_fps.glb (Blender Z-up), gun muzzle pointed along -Y (from gun=-0.118 toward LeftHand=-0.256)!
# Let's build our Pistol cleanly in standard glTF forward = -Z (Blender +Y) OR matching M4 (-Y in Blender) then center everything cleanly!
# Easier & 100% consistent: transform baked hands so camera is at (0,0,0), forward is +Y in Blender (-> -Z in glTF Y-up, NO PI flip needed!).
# Wait: in Blender Z-up, M4 faces -Y! So rotating hands +180 deg around Z makes them face +Y (= -Z in glTF Three.js forward!) and puts cam at (0,0,0)!
rot_z_180 = Matrix.Rotation(math.pi, 4, 'Z')
# Place origin right at the pistol rear sight / hand center for super-clean ADS & recoil pivoting!
grip_ref = rh_pos.copy()

pistol_root = bpy.data.objects.new("PistolRoot", None)
bpy.context.scene.collection.objects.link(pistol_root)

for ho in baked_hand_objs:
    # Shift right palm center to pistol grip center (0.0, -0.022, -0.025) and rotate 180 deg Z so hands point +Y (= Three.js -Z)!
    mat = Matrix.Translation(Vector((0.008, -0.020, -0.024))) @ rot_z_180 @ Matrix.Translation(-grip_ref) @ ho.matrix_world
    ho.matrix_world = mat
    bpy.context.view_layer.update()
    ho.parent = pistol_root

# ==================== BUILD AAA BLACK OPS 4 STRIFE-9 TACTICAL PISTOL ====================
def make_mat(name, base_col, metallic=0.8, roughness=0.35, emissive=None, emissive_str=0.0):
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

mat_slide = make_mat("PistolSlideSteel", (0.065, 0.070, 0.078), metallic=0.86, roughness=0.30)
mat_frame = make_mat("PistolPolymer", (0.042, 0.044, 0.048), metallic=0.08, roughness=0.66)
mat_grip = make_mat("PistolStipple", (0.028, 0.030, 0.033), metallic=0.05, roughness=0.82)
mat_barrel = make_mat("PistolBarrelStainless", (0.48, 0.49, 0.52), metallic=0.95, roughness=0.22)
mat_dark = make_mat("PistolDarkMetal", (0.030, 0.032, 0.035), metallic=0.78, roughness=0.40)
mat_tritium = make_mat("PistolTritiumGreen", (0.12, 1.0, 0.34), metallic=0.0, roughness=0.2, emissive=(0.14, 1.0, 0.38), emissive_str=9.0)

def add_box(name, size, loc, rot=(0,0,0), bevel=0.0018, mat=mat_frame, parent=pistol_root):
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
    # Crisp machined-steel split normals (no puffy pillow shading on beveled flats!)
    es = obj.modifiers.new(name="EdgeSplit", type='EDGE_SPLIT')
    es.split_angle = math.radians(32.0)
    obj.parent = parent
    return obj

def add_cyl(name, r, depth, loc, rot=(0,0,0), segs=20, mat=mat_barrel, parent=pistol_root):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r, radius2=r, depth=depth)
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
    # Crisp machined-steel split normals (no puffy pillow shading on beveled flats!)
    es = obj.modifiers.new(name="EdgeSplit", type='EDGE_SPLIT')
    es.split_angle = math.radians(32.0)
    obj.parent = parent
    return obj

# Pistol dimensions in meters (real full-size tactical 9mm: length ~21cm along +Y, height ~13.5cm along +Z, width ~3.1cm along X!)
# Seated cleanly inside RightHand grip: grip runs downward from Z=+0.005 to Z=-0.095 around Y=-0.02!
frame_grp = bpy.data.objects.new("PistolFrame", None)
bpy.context.scene.collection.objects.link(frame_grp)
frame_grp.parent = pistol_root

# 1. Lower Polymer Dustcover & Frame Rail (Y from -0.045 to +0.145, Z = +0.014)
add_box("FrameBody", (0.0285, 0.190, 0.022), (0.0, 0.050, 0.012), bevel=0.0025, mat=mat_frame, parent=frame_grp)
# Underbarrel Picatinny Accessory Rail teeth (4 lugs!)
for i in range(4):
    add_box(f"RailLug_{i}", (0.021, 0.009, 0.0055), (0.0, 0.088 + i * 0.014, -0.001), bevel=0.0008, mat=mat_dark, parent=frame_grp)

# 2. Ergonomic Angled Pistol Grip (18 deg rake!) + Stippled Side Panels + Beavertail
add_box("GripCore", (0.030, 0.050, 0.105), (0.0, -0.026, -0.044), rot=(math.radians(-17), 0, 0), bevel=0.0055, mat=mat_frame, parent=frame_grp)
add_box("GripStippleL", (0.032, 0.038, 0.072), (0.0, -0.026, -0.045), rot=(math.radians(-17), 0, 0), bevel=0.003, mat=mat_grip, parent=frame_grp)
add_box("Beavertail", (0.024, 0.028, 0.014), (0.0, -0.048, 0.014), rot=(math.radians(10), 0, 0), bevel=0.003, mat=mat_frame, parent=frame_grp)
add_box("MagwellFlare", (0.035, 0.056, 0.012), (0.0, -0.042, -0.093), rot=(math.radians(-17), 0, 0), bevel=0.0025, mat=mat_dark, parent=frame_grp)

# 3. Squared Tactical Trigger Guard + Curved Trigger + Controls
add_box("TriggerGuardBottom", (0.013, 0.054, 0.0065), (0.0, 0.025, -0.025), bevel=0.0015, mat=mat_frame, parent=frame_grp)
add_box("TriggerGuardFront", (0.013, 0.007, 0.032), (0.0, 0.050, -0.010), rot=(math.radians(10), 0, 0), bevel=0.0015, mat=mat_frame, parent=frame_grp)
add_box("Trigger", (0.0075, 0.008, 0.024), (0.0, 0.022, -0.007), rot=(math.radians(-18), 0, 0), bevel=0.0015, mat=mat_dark, parent=frame_grp)
add_box("SlideStopL", (0.004, 0.022, 0.007), (-0.0155, 0.010, 0.021), bevel=0.001, mat=mat_dark, parent=frame_grp)
add_box("MagRelease", (0.005, 0.011, 0.009), (-0.0155, -0.002, -0.006), bevel=0.001, mat=mat_dark, parent=frame_grp)

# 4. Removable Magazine (separate object for crisp reload drop/insert animation!)
mag_grp = bpy.data.objects.new("PistolMagazine", None)
bpy.context.scene.collection.objects.link(mag_grp)
mag_grp.parent = pistol_root
add_box("MagBody", (0.022, 0.036, 0.105), (0.0, -0.027, -0.048), rot=(math.radians(-17), 0, 0), bevel=0.002, mat=mat_dark, parent=mag_grp)
add_box("MagBaseplate", (0.031, 0.050, 0.014), (0.0, -0.045, -0.101), rot=(math.radians(-17), 0, 0), bevel=0.0025, mat=mat_frame, parent=mag_grp)

# 5. Stainless Match-Grade Barrel + Chamber Hood (visible through ejection port when slide blows back!)
add_cyl("BarrelTube", 0.0078, 0.145, (0.0, 0.078, 0.036), rot=(math.pi / 2, 0, 0), mat=mat_barrel, parent=frame_grp)
add_cyl("BarrelBore", 0.0048, 0.015, (0.0, 0.146, 0.036), rot=(math.pi / 2, 0, 0), mat=mat_dark, parent=frame_grp)
add_box("ChamberHood", (0.018, 0.044, 0.017), (0.0, 0.038, 0.037), bevel=0.0015, mat=mat_barrel, parent=frame_grp)
add_cyl("RecoilGuideRod", 0.0045, 0.085, (0.0, 0.106, 0.020), rot=(math.pi / 2, 0, 0), mat=mat_barrel, parent=frame_grp)

# 6. RECIPROCATING MACHINED STEEL SLIDE + CRISP 3-DOT TRITIUM IRON SIGHTS!
slide_grp = bpy.data.objects.new("PistolSlide", None)
bpy.context.scene.collection.objects.link(slide_grp)
slide_grp.parent = pistol_root

# Main beveled slide top & sides (split cleanly around right-side ejection port!)
add_box("SlideRear", (0.029, 0.068, 0.028), (0.0, -0.016, 0.036), bevel=0.0032, mat=mat_slide, parent=slide_grp)
add_box("SlideFront", (0.029, 0.092, 0.028), (0.0, 0.104, 0.036), bevel=0.0032, mat=mat_slide, parent=slide_grp)
# Left bridge across ejection port (so right side shows stainless chamber hood!)
add_box("SlidePortLeft", (0.010, 0.044, 0.028), (-0.0095, 0.038, 0.036), bevel=0.002, mat=mat_slide, parent=slide_grp)
# Top chamfered rib along slide
add_box("SlideTopRib", (0.021, 0.090, 0.005), (0.0, 0.103, 0.0495), bevel=0.0015, mat=mat_slide, parent=slide_grp)
add_box("SlideRearCap", (0.024, 0.006, 0.022), (0.0, -0.049, 0.035), bevel=0.001, mat=mat_dark, parent=slide_grp)

# Aggressive Black Ops 4 rear & front cocking serrations!
for i in range(6):
    add_box(f"SerrRear_{i}", (0.0306, 0.0028, 0.019), (0.0, -0.040 + i * 0.0065, 0.035), rot=(math.radians(-10), 0, 0), bevel=0.0005, mat=mat_dark, parent=slide_grp)
for i in range(4):
    add_box(f"SerrFront_{i}", (0.0306, 0.0028, 0.017), (0.0, 0.106 + i * 0.0065, 0.035), rot=(math.radians(-10), 0, 0), bevel=0.0005, mat=mat_dark, parent=slide_grp)

# === ULTRA-CRISP 3-DOT GREEN TRITIUM COMBAT IRON SIGHTS (BO4 STRIFE STYLE!) ===
# Rear U-notch combat iron sight: wide clean sight channel (gap = 6.4mm) with 2 glowing green tritium dots!
SIGHT_BASE_Z = 0.050
add_box("RearSightBase", (0.022, 0.013, 0.0035), (0.0, -0.038, SIGHT_BASE_Z + 0.0015), bevel=0.0006, mat=mat_dark, parent=slide_grp)
add_box("RearSightPostL", (0.0072, 0.012, 0.0095), (-0.0074, -0.038, SIGHT_BASE_Z + 0.0065), bevel=0.0008, mat=mat_dark, parent=slide_grp)
add_box("RearSightPostR", (0.0072, 0.012, 0.0095), (0.0074, -0.038, SIGHT_BASE_Z + 0.0065), bevel=0.0008, mat=mat_dark, parent=slide_grp)
# 2 Glowing Green Tritium Rear Dots (facing back toward shooter's eye at -Y!)
add_cyl("TritiumRearL", 0.00145, 0.002, (-0.0074, -0.0442, SIGHT_BASE_Z + 0.0078), rot=(math.pi / 2, 0, 0), segs=12, mat=mat_tritium, parent=slide_grp)
add_cyl("TritiumRearR", 0.00145, 0.002, (0.0074, -0.0442, SIGHT_BASE_Z + 0.0078), rot=(math.pi / 2, 0, 0), segs=12, mat=mat_tritium, parent=slide_grp)

# Front Combat Blade Sight + Bright Center Green Tritium Dot (aligned at exact same Z = SIGHT_BASE_Z + 0.0078!)
add_box("FrontSightBlade", (0.0036, 0.014, 0.0105), (0.0, 0.138, SIGHT_BASE_Z + 0.0062), bevel=0.0006, mat=mat_dark, parent=slide_grp)
add_cyl("TritiumFront", 0.00165, 0.002, (0.0, 0.1308, SIGHT_BASE_Z + 0.0078), rot=(math.pi / 2, 0, 0), segs=12, mat=mat_tritium, parent=slide_grp)

# Exact ADS Iron-Sight Alignment Empty (at exact Tritium height Z = 0.0578, Y = -0.038!)
sight_anchor = bpy.data.objects.new("IronSightAnchor", None)
bpy.context.scene.collection.objects.link(sight_anchor)
sight_anchor.location = (0.0, -0.038, SIGHT_BASE_Z + 0.0078)
sight_anchor.parent = pistol_root

muzzle_anchor = bpy.data.objects.new("PistolMuzzleAnchor", None)
bpy.context.scene.collection.objects.link(muzzle_anchor)
muzzle_anchor.location = (0.0, 0.156, 0.036)
muzzle_anchor.parent = pistol_root

eject_anchor = bpy.data.objects.new("PistolEjectAnchor", None)
bpy.context.scene.collection.objects.link(eject_anchor)
eject_anchor.location = (0.016, 0.038, 0.042)
eject_anchor.parent = pistol_root

# Export clean glTF 2.0 GLB with modifiers applied (crisp split machined normals!)
bpy.ops.export_scene.gltf(
    filepath=OUT_PATH,
    export_format='GLB',
    export_yup=True,
    export_apply=True,
    export_normals=True,
    export_materials='EXPORT',
    export_animations=False,
)
print(f"EXPORTED AAA TACTICAL PISTOL GLB: {OUT_PATH} ({os.path.getsize(OUT_PATH)/1024:.0f} KB)")

# Render bright 3/4 studio check in Blender EEVEE so we verify exact gloved hand grip & iron sights!
world = bpy.data.worlds.new("Studio")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.16, 0.18, 0.20, 1.0)
world.node_tree.nodes["Background"].inputs[1].default_value = 1.4
bpy.context.scene.world = world

cam_data = bpy.data.cameras.new("PreviewCam")
cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
bpy.context.scene.collection.objects.link(cam_obj)
cam_obj.location = (-0.22, -0.26, 0.15)
direction = Vector((0.0, 0.02, 0.01)) - cam_obj.location
cam_obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
bpy.context.scene.camera = cam_obj

for name, rot, en in [("Key", (0.7, 0.3, -0.6), 4.0), ("Fill", (1.0, -0.4, 2.2), 2.0)]:
    ld = bpy.data.lights.new(name, type='SUN')
    ld.energy = en
    lo = bpy.data.objects.new(name, ld)
    bpy.context.scene.collection.objects.link(lo)
    lo.rotation_euler = rot

bpy.context.scene.render.engine = 'BLENDER_EEVEE'
bpy.context.scene.render.resolution_x = 960
bpy.context.scene.render.resolution_y = 540
bpy.context.scene.render.filepath = PREVIEW_PATH
bpy.ops.render.render(write_still=True)
print("RENDERED PISTOL PREVIEW:", PREVIEW_PATH)
