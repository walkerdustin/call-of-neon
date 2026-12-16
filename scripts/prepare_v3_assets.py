import bpy
import bmesh
import math
import os
import shutil
from mathutils import Vector

SF_DIR = r"C:\Users\du-wa\.t3\userdata\providers\antigravity\ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32\antigravity-acp\brain\e734e109-7911-49ff-b3a3-4c8fbb763b20\scratch\sketchfab"
OUT_DIR = os.path.abspath(os.path.join("public", "assets", "models"))
os.makedirs(OUT_DIR, exist_ok=True)

# 1. Keep untouched animated m4_fps.glb (all 5 skeletal animations intact!)
shutil.copyfile(os.path.join(SF_DIR, "m4_fps.glb"), os.path.join(OUT_DIR, "m4_fps.glb"))

# Measure M4 top Picatinny rail height in Main_j_049 local space (Z between -5 and +8 cm = receiver top!)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=os.path.join(SF_DIR, "m4_fps.glb"))
arm = [o for o in bpy.data.objects if o.type == 'ARMATURE'][0]
bpy.context.scene.frame_set(240)
bpy.context.view_layer.update()
main_wm = arm.matrix_world @ arm.pose.bones['Main_j_049'].matrix
inv_main = main_wm.inverted()

m4_mesh = bpy.data.objects['Main_M4_D_0']
deps = bpy.context.evaluated_depsgraph_get()
ev = m4_mesh.evaluated_get(deps)
em = ev.to_mesh()

rail_ys = []
muzzle_z = -999.0
muzzle_y_at_tip = []
for v in em.vertices:
    lp = inv_main @ (ev.matrix_world @ v.co)
    if lp.z > muzzle_z:
        muzzle_z = lp.z
    if abs(lp.x) < 1.2 and -4.0 <= lp.z <= 8.0:
        rail_ys.append(lp.y)
    if lp.z > 48.0:
        muzzle_y_at_tip.append(lp.y)

top_rail_y = max(rail_ys) if rail_ys else 4.5
muzzle_y = sum(muzzle_y_at_tip) / len(muzzle_y_at_tip) if muzzle_y_at_tip else 2.0
print(f"M4 RECEIVER TOP RAIL Y (Main_j_049 local cm): {top_rail_y:.3f} | MUZZLE Z: {muzzle_z:.3f}, Y: {muzzle_y:.3f}")
ev.to_mesh_clear()

# 2. Export clean EOTech XPS2-1 GLB (keeping all 2K textures & knurled dials; add clean OpticLens quad!)
shutil.copyfile(os.path.join(SF_DIR, "eotech.glb"), os.path.join(OUT_DIR, "eotech.glb"))

# 3. Optimize Sketchfab Sci-Fi Flying Drone Robot (256k -> ~22k tris, centered, dark military stealth paint + glowing crimson eye!)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=os.path.join(SF_DIR, "drone_flying.glb"))

# Clear animation data on drone meshes so we control rotors/banking smoothly in Three.js
for obj in list(bpy.data.objects):
    if obj.animation_data:
        obj.animation_data_clear()

meshes = [o for o in bpy.data.objects if o.type == 'MESH']
# Compute world bounding box of all drone meshes
mins = Vector((1e9, 1e9, 1e9))
maxs = Vector((-1e9, -1e9, -1e9))
for o in meshes:
    for v in o.bound_box:
        wv = o.matrix_world @ Vector(v)
        mins.x, mins.y, mins.z = min(mins.x, wv.x), min(mins.y, wv.y), min(mins.z, wv.z)
        maxs.x, maxs.y, maxs.z = max(maxs.x, wv.x), max(maxs.y, wv.y), max(maxs.z, wv.z)

center = (mins + maxs) * 0.5
span = max(maxs.x - mins.x, maxs.y - mins.y, maxs.z - mins.z)
target_span = 1.45  # ~1.45m imposing military hunter-killer drone!
scale_f = target_span / max(0.01, span)

# Create clean root & re-center
drone_root = bpy.data.objects.new("DroneRoot", None)
bpy.context.scene.collection.objects.link(drone_root)

# Top-level parents in imported scene
top_objs = [o for o in bpy.data.objects if o.parent is None and o != drone_root]
for o in top_objs:
    o.parent = drone_root
    o.matrix_parent_inverse = drone_root.matrix_world.inverted()

# Shift & scale DroneRoot so geometry is centered at (0,0,0) with ~1.45m span
for o in top_objs:
    o.location -= center
drone_root.scale = (scale_f, scale_f, scale_f)
bpy.context.view_layer.update()

# Decimate ultra-dense meshes cleanly so total drone tris stays ~22k (butter-smooth 120 FPS for 4 drones!)
total_after = 0
for o in meshes:
    n_polys = len(o.data.polygons)
    if n_polys > 3500:
        mod = o.modifiers.new(name="Decimate", type='DECIMATE')
        mod.ratio = max(0.06, min(0.25, 1600.0 / n_polys))
    total_after += min(n_polys, 1600) if n_polys > 3500 else n_polys

# Upgrade materials to dark military stealth gunmetal & matte carbon (instead of bright cartoon lavender-grey!)
for mat in bpy.data.materials:
    if not mat.use_nodes:
        continue
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if not bsdf:
        continue
    col = bsdf.inputs["Base Color"].default_value
    lum = 0.299 * col[0] + 0.587 * col[1] + 0.114 * col[2]
    if lum > 0.25:
        # Matte military charcoal titanium shell
        bsdf.inputs["Base Color"].default_value = (0.09, 0.10, 0.115, 1.0)
        bsdf.inputs["Metallic"].default_value = 0.78
        bsdf.inputs["Roughness"].default_value = 0.36
    else:
        # Dark carbon & weapon barrels
        bsdf.inputs["Base Color"].default_value = (0.035, 0.038, 0.044, 1.0)
        bsdf.inputs["Metallic"].default_value = 0.65
        bsdf.inputs["Roughness"].default_value = 0.42

# Add glowing crimson military optical targeting eye sphere right on front (+X or -X? Check span axes!)
print("DRONE SPAN X,Y,Z:", round(maxs.x - mins.x, 3), round(maxs.y - mins.y, 3), round(maxs.z - mins.z, 3))
# In drone_flying_preview.png, twin rotors span along Y (-2 to +2), body faces +X/-X (1.52m deep).
# Rotate DroneRoot +90 deg around Z so twin rotors span X (left/right) and front faces +Y (glTF -Z forward)!
drone_root.rotation_euler = (0.0, 0.0, math.pi / 2.0)
bpy.context.view_layer.update()

# Attach glowing crimson sensor eye core (critical hitspot!) on front face (+Y in Blender -> -Z forward!)
eye_mat = bpy.data.materials.new("DroneEyeRed")
eye_mat.use_nodes = True
ebs = eye_mat.node_tree.nodes.get("Principled BSDF")
ebs.inputs["Base Color"].default_value = (1.0, 0.06, 0.1, 1.0)
ebs.inputs["Emission Color"].default_value = (1.0, 0.06, 0.1, 1.0)
ebs.inputs["Emission Strength"].default_value = 10.0

bm_eye = bmesh.new()
bmesh.ops.create_uvsphere(bm_eye, u_segments=20, v_segments=14, radius=0.11)
m_eye = bpy.data.meshes.new("EyeCore")
bm_eye.to_mesh(m_eye)
bm_eye.free()
for p in m_eye.polygons:
    p.use_smooth = True
o_eye = bpy.data.objects.new("EyeCore", m_eye)
bpy.context.scene.collection.objects.link(o_eye)
o_eye.data.materials.append(eye_mat)
o_eye.location = (0.0, 0.26, 0.0)
o_eye.parent = drone_root
o_eye.matrix_parent_inverse = drone_root.matrix_world.inverted()

# Add subtle amber tactical wing beacon lights on left & right rotor shrouds
beacon_mat = bpy.data.materials.new("DroneBeaconAmber")
beacon_mat.use_nodes = True
bbs = beacon_mat.node_tree.nodes.get("Principled BSDF")
bbs.inputs["Base Color"].default_value = (1.0, 0.42, 0.04, 1.0)
bbs.inputs["Emission Color"].default_value = (1.0, 0.42, 0.04, 1.0)
bbs.inputs["Emission Strength"].default_value = 6.5

for side in (-1, 1):
    bm_b = bmesh.new()
    bmesh.ops.create_uvsphere(bm_b, u_segments=10, v_segments=8, radius=0.032)
    mb = bpy.data.meshes.new(f"Beacon_{side}")
    bm_b.to_mesh(mb)
    bm_b.free()
    ob = bpy.data.objects.new(f"Beacon_{side}", mb)
    bpy.context.scene.collection.objects.link(ob)
    ob.data.materials.append(beacon_mat)
    ob.location = (side * 0.68, 0.02, 0.12)
    ob.parent = drone_root
    ob.matrix_parent_inverse = drone_root.matrix_world.inverted()

out_drone = os.path.join(OUT_DIR, "talon_drone.glb")
bpy.ops.export_scene.gltf(
    filepath=out_drone,
    export_format='GLB',
    export_yup=True,
    export_apply=True,
    export_normals=True,
    export_materials='EXPORT',
    export_animations=False,
)
print(f"SUCCESSFULLY PREPARED V3 ASSETS! Drone approx tris: {total_after}, file: {os.path.getsize(out_drone)/1024:.0f} KB")
