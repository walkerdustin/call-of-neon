import bpy
import bmesh
import math
import os

OUT_DIR = os.path.abspath(os.path.join("public", "assets", "models"))
os.makedirs(OUT_DIR, exist_ok=True)

def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def make_mat(name, base_color, metallic=0.0, roughness=0.5, clearcoat=0.0, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = clearcoat
    if emission is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat

def new_empty(name, parent=None, loc=(0, 0, 0), rot=(0, 0, 0)):
    obj = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = rot
    if parent:
        obj.parent = parent
    return obj

def finalize_mesh(bm, name, mat, parent, loc=(0, 0, 0), rot=(0, 0, 0), bevel_width=0.01, bevel_segs=2, uv_scale=1.5):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel_width > 0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel_width,
            segments=bevel_segs,
            profile=0.5,
            affect='EDGES',
            clamp_overlap=True,
        )
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            v = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (v.x * uv_scale, v.y * uv_scale)
            elif ax >= ay and ax >= az:
                loop[uv_layer].uv = (v.y * uv_scale, v.z * uv_scale)
            else:
                loop[uv_layer].uv = (v.x * uv_scale, v.z * uv_scale)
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
    mod = obj.modifiers.new(name="EdgeSplit", type='EDGE_SPLIT')
    mod.split_angle = math.radians(34.0)
    mod.use_edge_angle = True
    return obj

def add_box(name, size, loc, mat, parent, rot=(0,0,0), bevel=0.012, segs=2, taper_y=1.0, taper_z=1.0, uv_scale=1.5):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    sx, sy, sz = size
    for v in bm.verts:
        ty = 1.0 if v.co.z < 0 else taper_y
        tz = 1.0 if v.co.y < 0 else taper_z
        v.co.x *= sx * ty * tz
        v.co.y *= sy
        v.co.z *= sz * tz
    return finalize_mesh(bm, name, mat, parent, loc=loc, rot=rot, bevel_width=bevel, bevel_segs=segs, uv_scale=uv_scale)

def add_cyl(name, r1, r2, depth, segs_rad, loc, mat, parent, rot=(0,0,0), bevel=0.006, uv_scale=1.5):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs_rad, radius1=r1, radius2=r2, depth=depth)
    return finalize_mesh(bm, name, mat, parent, loc=loc, rot=rot, bevel_width=bevel, bevel_segs=1, uv_scale=uv_scale)

def add_sphere(name, radius, segs, rings, loc, mat, parent):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=radius)
    return finalize_mesh(bm, name, mat, parent, loc=loc, bevel_width=0.0, uv_scale=2.0)

def add_duct_ring(name, outer_r, inner_r, height, segs, loc, mat, parent, rot=(0,0,0)):
    bm = bmesh.new()
    # Create beveled octagonal/cylindrical duct shroud
    for i in range(segs):
        a0 = (i / segs) * math.tau
        a1 = ((i + 1) / segs) * math.tau
        v_o_b0 = bm.verts.new((math.cos(a0)*outer_r, math.sin(a0)*outer_r, -height/2))
        v_o_b1 = bm.verts.new((math.cos(a1)*outer_r, math.sin(a1)*outer_r, -height/2))
        v_o_t0 = bm.verts.new((math.cos(a0)*outer_r, math.sin(a0)*outer_r,  height/2))
        v_o_t1 = bm.verts.new((math.cos(a1)*outer_r, math.sin(a1)*outer_r,  height/2))
        v_i_b0 = bm.verts.new((math.cos(a0)*inner_r, math.sin(a0)*inner_r, -height/2))
        v_i_b1 = bm.verts.new((math.cos(a1)*inner_r, math.sin(a1)*inner_r, -height/2))
        v_i_t0 = bm.verts.new((math.cos(a0)*inner_r, math.sin(a0)*inner_r,  height/2))
        v_i_t1 = bm.verts.new((math.cos(a1)*inner_r, math.sin(a1)*inner_r,  height/2))
        bm.faces.new((v_o_b0, v_o_b1, v_o_t1, v_o_t0))
        bm.faces.new((v_i_b1, v_i_b0, v_i_t0, v_i_t1))
        bm.faces.new((v_o_t0, v_o_t1, v_i_t1, v_i_t0))
        bm.faces.new((v_i_b0, v_i_b1, v_o_b1, v_o_b0))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
    return finalize_mesh(bm, name, mat, parent, loc=loc, rot=rot, bevel_width=0.008, bevel_segs=2, uv_scale=2.0)

# ==============================================================================
# PART 1: TALON-X HUNTER-KILLER COMBAT DRONE (talon_drone.glb)
# ==============================================================================
clear_scene()
D_ARMOR  = make_mat("DroneArmor",    (0.08, 0.09, 0.11),   metallic=0.78, roughness=0.30, clearcoat=0.35)
D_CARBON = make_mat("DroneCarbon",   (0.055, 0.06, 0.072), metallic=0.25, roughness=0.36, clearcoat=0.4)
D_METAL  = make_mat("DroneMetal",    (0.26, 0.29, 0.34),   metallic=0.92, roughness=0.25)
D_AMBER  = make_mat("DroneAmber",    (0.92, 0.42, 0.04),   metallic=0.35, roughness=0.35)
D_RED    = make_mat("DroneEyeRed",   (1.0, 0.06, 0.12),    metallic=0.0,  roughness=0.1, emission=(1.0, 0.05, 0.12), emission_strength=9.0)
D_THRUST = make_mat("DroneThruster", (0.0, 0.78, 1.0),     metallic=0.0,  roughness=0.1, emission=(0.0, 0.85, 1.0), emission_strength=6.5)

drone_root = new_empty("DroneRoot")
# Central armored stealth fuselage (faces +Y in Blender -> -Z in Three.js, or +Z after rotation; let's face +Y!)
add_box("ChassisCore",  (0.42, 0.62, 0.24), (0, 0.0, 0.02), D_ARMOR,  drone_root, bevel=0.032, segs=3, taper_y=0.78, taper_z=0.76)
add_box("TopCarapace",  (0.34, 0.48, 0.12), (0, -0.02, 0.15), D_CARBON, drone_root, bevel=0.024, segs=2, taper_y=0.7)
add_box("FrontCowl",    (0.32, 0.22, 0.15), (0, 0.28, 0.05), D_ARMOR,  drone_root, rot=(-0.22, 0, 0), bevel=0.02)
add_box("AmberStripeL", (0.045, 0.34, 0.015), (-0.13, -0.02, 0.205), D_AMBER, drone_root, bevel=0.003)
add_box("AmberStripeR", (0.045, 0.34, 0.015), ( 0.13, -0.02, 0.205), D_AMBER, drone_root, bevel=0.003)
# Rear heatsinks & twin antennas
for i in range(4):
    add_box(f"Heatsink_{i}", (0.28, 0.06, 0.025), (0, -0.32, -0.03 + i*0.045), D_METAL, drone_root, bevel=0.004, segs=1)
add_cyl("AntennaL", 0.008, 0.003, 0.26, 8, (-0.11, -0.22, 0.27), D_METAL, drone_root, rot=(-0.32, -0.12, 0), bevel=0.001)
add_cyl("AntennaR", 0.006, 0.002, 0.19, 8, ( 0.11, -0.22, 0.24), D_METAL, drone_root, rot=(-0.28,  0.12, 0), bevel=0.001)

# Armored Crimson Optical Sensor Eye (CRITICAL HIT WEAKSPOT!)
eye_grp = new_empty("DroneEye", drone_root, loc=(0.0, 0.34, -0.01))
add_cyl("EyeBezel", 0.115, 0.095, 0.10, 20, (0, -0.02, 0), D_METAL, eye_grp, rot=(math.pi/2, 0, 0), bevel=0.008)
add_sphere("EyeCore", 0.078, 20, 14, (0, 0.02, 0), D_RED, eye_grp)
add_box("EyeBrow", (0.22, 0.10, 0.028), (0, 0.02, 0.092), D_CARBON, eye_grp, rot=(-0.25, 0, 0), bevel=0.006)

# Underslung Dual-Barrel Micro-Turret
wep_grp = new_empty("WeaponPod", drone_root, loc=(0.0, 0.12, -0.17))
add_box("TurretHousing", (0.16, 0.24, 0.10), (0, 0, 0), D_METAL, wep_grp, bevel=0.012)
add_cyl("BarrelL", 0.018, 0.015, 0.30, 12, (-0.048, 0.19, -0.01), D_ARMOR, wep_grp, rot=(math.pi/2, 0, 0), bevel=0.002)
add_cyl("BarrelR", 0.018, 0.015, 0.30, 12, ( 0.048, 0.19, -0.01), D_ARMOR, wep_grp, rot=(math.pi/2, 0, 0), bevel=0.002)
add_cyl("LaserLens", 0.015, 0.015, 0.04, 12, (0.0, 0.14, 0.015), D_RED, wep_grp, rot=(math.pi/2, 0, 0), bevel=0.001)

# Twin Articulated Vectored Turbine Pods (Left & Right)
for side, label in ((-1, "Left"), (1, "Right")):
    arm_x = side * 0.34
    add_box(f"{label}Pylon", (0.34, 0.15, 0.085), (arm_x, -0.02, 0.05), D_METAL, drone_root, rot=(0, side * -0.14, side * -0.12), bevel=0.012)
    pod = new_empty(f"{label}Pod", drone_root, loc=(side * 0.62, -0.04, 0.07))
    add_duct_ring(f"{label}Shroud", 0.25, 0.19, 0.15, 20, (0, 0, 0), D_ARMOR, pod)
    add_duct_ring(f"{label}ThrustRing", 0.195, 0.175, 0.025, 20, (0, 0, -0.068), D_THRUST, pod)
    # Outer aggressive swept winglet with red strobe tip
    add_box(f"{label}Winglet", (0.24, 0.22, 0.032), (side * 0.32, -0.06, 0.03), D_CARBON, pod, rot=(0.08, side * 0.32, side * -0.25), bevel=0.007)
    add_box(f"{label}Strobe",  (0.025, 0.14, 0.018), (side * 0.43, -0.08, 0.065), D_RED, pod, bevel=0.003)
    # Spinning 6-blade turbine rotor
    rotor = new_empty(f"{label}Rotor", pod, loc=(0, 0, 0.01))
    add_cyl(f"{label}Hub", 0.048, 0.042, 0.07, 14, (0, 0, 0), D_METAL, rotor, bevel=0.005)
    for b in range(6):
        ang = (b / 6) * math.tau
        bx = math.cos(ang) * 0.105
        by = math.sin(ang) * 0.105
        add_box(f"{label}Blade_{b}", (0.14, 0.036, 0.008), (bx, by, 0), D_CARBON, rotor, rot=(0.35, 0, ang), bevel=0.001, segs=1)

bpy.ops.export_scene.gltf(
    filepath=os.path.join(OUT_DIR, "talon_drone.glb"),
    export_format='GLB',
    export_yup=True,
    export_apply=True,
    export_normals=True,
    export_materials='EXPORT',
)
print("SUCCESSFULLY EXPORTED: talon_drone.glb")

# ==============================================================================
# PART 2: MODULAR HIGH-DETAIL FACILITY PROPS (facility_props.glb)
# ==============================================================================
clear_scene()
P_STEEL   = make_mat("PropSteel",   (0.16, 0.18, 0.21), metallic=0.86, roughness=0.36)
P_DARK    = make_mat("PropDark",    (0.08, 0.09, 0.11), metallic=0.55, roughness=0.48)
P_CARBON  = make_mat("PropCarbon",  (0.07, 0.08, 0.095),metallic=0.2,  roughness=0.42)
P_AMBER   = make_mat("PropAmber",   (0.95, 0.48, 0.05), metallic=0.25, roughness=0.4)
P_CYAN_E  = make_mat("PropCyanGlow",(0.0, 0.9, 1.0),    metallic=0.0,  roughness=0.1, emission=(0.0, 0.9, 1.0), emission_strength=4.5)
P_AMBER_E = make_mat("PropAmberGlow",(1.0, 0.55, 0.05), metallic=0.0,  roughness=0.1, emission=(1.0, 0.55, 0.05), emission_strength=4.5)
P_WHITE_E = make_mat("PropLightEmit",(0.86, 0.95, 1.0), metallic=0.0,  roughness=0.1, emission=(0.86, 0.95, 1.0), emission_strength=7.5)

# 1. Ballistic Tactical Cover Barrier (approx 2.4m wide x 1.25m high x 0.45m deep)
cover = new_empty("BallisticCover")
add_box("CoverBase",   (2.40, 0.52, 0.20), (0, 0, 0.10), P_STEEL,  cover, bevel=0.025)
add_box("CoverCore",   (2.26, 0.32, 0.98), (0, 0, 0.68), P_DARK,   cover, bevel=0.028, taper_y=0.92)
add_box("CoverArmorF", (1.96, 0.08, 0.72), (0, 0.17, 0.68), P_CARBON, cover, bevel=0.018)
add_box("CoverArmorB", (1.96, 0.08, 0.72), (0,-0.17, 0.68), P_CARBON, cover, bevel=0.018)
add_box("CoverTopCap", (2.34, 0.36, 0.10), (0, 0, 1.21), P_STEEL,  cover, bevel=0.022)
for sx in (-1.06, 1.06):
    add_box(f"CoverRib_{sx}", (0.14, 0.40, 1.08), (sx, 0, 0.68), P_STEEL, cover, bevel=0.018)
add_box("CoverTrimF",  (1.80, 0.02, 0.03), (0, 0.215, 1.08), P_CYAN_E, cover, bevel=0.004)
add_box("CoverTrimB",  (1.80, 0.02, 0.03), (0,-0.215, 1.08), P_AMBER, cover, bevel=0.004)

# 2. Heavy Tactical Munitions Crate (1.3m x 0.9m x 0.85m)
crate = new_empty("TacticalCrate")
add_box("CrateBody", (1.28, 0.86, 0.78), (0, 0, 0.42), P_DARK,  crate, bevel=0.03)
add_box("CrateLid",  (1.34, 0.92, 0.14), (0, 0, 0.82), P_STEEL, crate, bevel=0.024)
for sx in (-0.42, 0.0, 0.42):
    add_box(f"CrateRib_{sx}", (0.10, 0.91, 0.72), (sx, 0, 0.42), P_STEEL, crate, bevel=0.012)
for sx in (-0.36, 0.36):
    add_box(f"CrateLatch_{sx}", (0.08, 0.06, 0.18), (sx, 0.46, 0.72), P_AMBER, crate, bevel=0.008)
add_box("CrateLight", (0.28, 0.02, 0.035), (0, 0.44, 0.52), P_AMBER_E, crate, bevel=0.004)

# 3. Heavy Pneumatic Blast Door (4.8m wide x 4.2m tall x 0.55m deep)
door = new_empty("BlastDoor")
add_box("DoorFrameL", (0.55, 0.72, 4.30), (-2.45, 0, 2.15), P_STEEL, door, bevel=0.035)
add_box("DoorFrameR", (0.55, 0.72, 4.30), ( 2.45, 0, 2.15), P_STEEL, door, bevel=0.035)
add_box("DoorHeader", (5.45, 0.78, 0.62), (0, 0, 4.35), P_STEEL, door, bevel=0.035)
add_box("DoorLeafL",  (2.14, 0.36, 4.02), (-1.10, 0, 2.02), P_DARK, door, bevel=0.028)
add_box("DoorLeafR",  (2.14, 0.36, 4.02), ( 1.10, 0, 2.02), P_DARK, door, bevel=0.028)
for iz in (0.75, 1.85, 2.95):
    add_box(f"DoorRibL_{iz}", (1.85, 0.14, 0.24), (-1.10, 0.20, iz), P_STEEL, door, bevel=0.018)
    add_box(f"DoorRibR_{iz}", (1.85, 0.14, 0.24), ( 1.10, 0.20, iz), P_STEEL, door, bevel=0.018)
add_box("DoorLockBar", (0.72, 0.22, 0.38), (0, 0.24, 1.85), P_AMBER, door, bevel=0.02)
add_box("DoorStatus",  (3.60, 0.08, 0.08), (0, 0.40, 4.32), P_AMBER_E, door, bevel=0.01)

# 4. Suspended Industrial Floodlight Rig
light_rig = new_empty("FloodlightRig")
add_box("LightHousing", (2.6, 0.68, 0.22), (0, 0, 0), P_DARK, light_rig, bevel=0.025)
add_box("LightBezel",   (2.5, 0.58, 0.08), (0, 0, -0.12), P_STEEL, light_rig, bevel=0.015)
add_box("LightDiffuser",(2.3, 0.44, 0.03), (0, 0, -0.155), P_WHITE_E, light_rig, bevel=0.005)
for sx in (-1.05, 1.05):
    add_cyl(f"LightRod_{sx}", 0.03, 0.03, 1.2, 10, (sx, 0, 0.65), P_STEEL, light_rig, bevel=0.004)

# 5. Ceiling Drone Deployment Hatch (Octagonal recessed bay)
hatch = new_empty("CeilingHatch")
add_duct_ring("HatchRing", 1.55, 1.18, 0.32, 8, (0, 0, 0), P_STEEL, hatch)
add_box("HatchRecess", (2.3, 2.3, 0.12), (0, 0, 0.14), P_DARK, hatch, bevel=0.01)
for k in range(4):
    ang = (k / 4) * math.tau + math.pi/4
    add_box(f"HatchBeacon_{k}", (0.34, 0.07, 0.05), (math.cos(ang)*1.38, math.sin(ang)*1.38, -0.16), P_AMBER_E, hatch, rot=(0, 0, ang + math.pi/2), bevel=0.006)

bpy.ops.export_scene.gltf(
    filepath=os.path.join(OUT_DIR, "facility_props.glb"),
    export_format='GLB',
    export_yup=True,
    export_apply=True,
    export_normals=True,
    export_materials='EXPORT',
)
print("SUCCESSFULLY EXPORTED: facility_props.glb")
