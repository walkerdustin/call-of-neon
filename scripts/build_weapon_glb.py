import bpy
import bmesh
import math
import os
from mathutils import Vector, Matrix, Euler

OUT_DIR = os.path.abspath(os.path.join("public", "assets", "models"))
os.makedirs(OUT_DIR, exist_ok=True)
OUT_GLB = os.path.join(OUT_DIR, "nx7_rifle.glb")

# Clean scene
bpy.ops.wm.read_factory_settings(use_empty=True)

def make_mat(name, base_color, metallic=0.0, roughness=0.5, clearcoat=0.0, emission=None, emission_strength=0.0, alpha=1.0):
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
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        mat.blend_method = 'BLEND'
    return mat

# Authentic Call of Duty: Black Ops 4 matte-tactical materials (dark anodized gunmetal, NOT bright chrome!)
MAT_GUNMETAL   = make_mat("GunmetalDark",   (0.055, 0.062, 0.072), metallic=0.82, roughness=0.44, clearcoat=0.05)
MAT_TITANIUM   = make_mat("TitaniumMachined",(0.13, 0.145, 0.165),  metallic=0.88, roughness=0.36, clearcoat=0.08)
MAT_CARBON     = make_mat("CarbonFiber",    (0.14, 0.15, 0.165),   metallic=0.18, roughness=0.42, clearcoat=0.18)
MAT_POLYMER    = make_mat("TacticalPolymer",(0.042, 0.046, 0.052), metallic=0.05, roughness=0.68)
MAT_RUBBER     = make_mat("RubberGrip",     (0.032, 0.035, 0.040), metallic=0.0,  roughness=0.88)
MAT_STEEL_BOLT = make_mat("BrushedSteel",   (0.42, 0.45, 0.49),    metallic=0.95, roughness=0.28)
MAT_BRASS      = make_mat("BrassAmmo",      (0.82, 0.60, 0.20),    metallic=0.95, roughness=0.22)
MAT_NEON_CYAN  = make_mat("NeonCyan",       (0.0, 0.9, 1.0),       metallic=0.0,  roughness=0.18, emission=(0.0, 0.9, 1.0), emission_strength=3.6)
MAT_NEON_AMBER = make_mat("NeonAmber",      (1.0, 0.56, 0.05),     metallic=0.0,  roughness=0.18, emission=(1.0, 0.56, 0.05), emission_strength=3.4)
MAT_OPTIC_LENS = make_mat("OpticLens",      (0.03, 0.14, 0.18),    metallic=0.0,  roughness=0.05, alpha=0.18)
MAT_AMMO_SCR   = make_mat("AmmoScreenMat",  (0.02, 0.05, 0.08),    metallic=0.0,  roughness=0.15, emission=(0.0, 0.8, 1.0), emission_strength=1.5)
MAT_SLEEVE     = make_mat("OperatorSleeve", (0.045, 0.052, 0.062), metallic=0.0,  roughness=0.90)
MAT_GLOVE      = make_mat("TacticalGlove",  (0.038, 0.042, 0.048), metallic=0.04, roughness=0.82)
MAT_ARMOR_KN   = make_mat("KnuckleArmor",   (0.075, 0.082, 0.095), metallic=0.35, roughness=0.48)

def new_empty(name, parent=None, loc=(0, 0, 0), rot=(0, 0, 0)):
    obj = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = rot
    if parent:
        obj.parent = parent
    return obj

def finalize_mesh(bm, name, mat, parent, loc=(0, 0, 0), rot=(0, 0, 0), bevel_width=0.0025, bevel_segs=2, smooth=True):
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
    # Cubic box-projection UV unwrap so PBR maps tile cleanly without distortion!
    uv_layer = bm.loops.layers.uv.verify()
    scale_uv = 4.0
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            v = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (v.x * scale_uv, v.y * scale_uv)
            elif ax >= ay and ax >= az:
                loop[uv_layer].uv = (v.y * scale_uv, v.z * scale_uv)
            else:
                loop[uv_layer].uv = (v.x * scale_uv, v.z * scale_uv)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    if smooth:
        for p in mesh.polygons:
            p.use_smooth = True

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    obj.location = loc
    obj.rotation_euler = rot
    if parent:
        obj.parent = parent

    # Crisp CNC hard-surface normals: keep flat faces razor-flat while ONLY micro-bevels shade smoothly!
    if smooth:
        mod = obj.modifiers.new(name="EdgeSplit", type='EDGE_SPLIT')
        mod.split_angle = math.radians(32.0)
        mod.use_edge_angle = True
    return obj

def add_box(name, size, loc, mat, parent, rot=(0,0,0), bevel=0.003, segs=2, taper_y=1.0, taper_z=1.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    sx, sy, sz = size
    for v in bm.verts:
        # Optional subtle taper along +Z or +Y (forward is -Z in Three.js, +Y in Blender -> glTF exporter maps Blender +Y to -Z!)
        tz = 1.0 if v.co.y < 0 else taper_z
        ty = 1.0 if v.co.z < 0 else taper_y
        v.co.x *= sx * ty * tz
        v.co.y *= sy
        v.co.z *= sz * tz
    return finalize_mesh(bm, name, mat, parent, loc=loc, rot=rot, bevel_width=bevel, bevel_segs=segs)

def add_cyl(name, r1, r2, depth, segs_rad, loc, mat, parent, rot=(0,0,0), bevel=0.0012):
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segs_rad,
        radius1=r1,
        radius2=r2,
        depth=depth,
    )
    return finalize_mesh(bm, name, mat, parent, loc=loc, rot=rot, bevel_width=bevel, bevel_segs=1)

# Coordinate convention in Blender before glTF Y-up export:
# Blender +X = Right, +Y = Forward (maps to -Z in Three.js!), +Z = Up (maps to +Y in Three.js!)
# Weapon origin (0,0,0) = center of upper receiver near sightline!
# Sightline center of optic glass will sit right at X=0.0, Z=0.092 so ADS alignment is mathematically exact!

weapon_root = new_empty("WeaponRoot")
receiver_grp = new_empty("ReceiverGroup", weapon_root)

# ================= 1. UPPER & LOWER MACHINED RECEIVER =================
# Main upper receiver body (angled tactical silhouette)
add_box("UpperReceiver", (0.046, 0.245, 0.048), (0.0, 0.015, 0.024), MAT_GUNMETAL, receiver_grp, bevel=0.005, segs=3, taper_y=0.84)
# Upper side chamfered armor cheek plates (Carbon fiber inserts)
add_box("ReceiverCarbonL", (0.008, 0.165, 0.028), (-0.023, 0.02, 0.022), MAT_CARBON, receiver_grp, bevel=0.0025)
add_box("ReceiverCarbonR", (0.008, 0.12,  0.028), ( 0.023, -0.02, 0.022), MAT_CARBON, receiver_grp, bevel=0.0025)
# Lower receiver & magwell
add_box("LowerReceiver", (0.042, 0.185, 0.046), (0.0, -0.005, -0.016), MAT_POLYMER, receiver_grp, bevel=0.004, segs=2)
add_box("MagwellFlare",  (0.048, 0.072, 0.052), (0.0, 0.052, -0.036), MAT_GUNMETAL, receiver_grp, rot=(0.08, 0, 0), bevel=0.004, taper_y=0.9)
# Brass deflector & ejection port frame on right side
add_box("EjectionPortRecess", (0.014, 0.068, 0.024), (0.019, 0.036, 0.024), MAT_RUBBER, receiver_grp, bevel=0.001)
add_box("BrassDeflector", (0.016, 0.022, 0.026), (0.025, -0.004, 0.024), MAT_TITANIUM, receiver_grp, rot=(0, 0, -0.35), bevel=0.003)
# Subtle glowing cyan tactical channel strips along receiver flanks
add_box("CyanAccentL", (0.003, 0.115, 0.0035), (-0.0268, 0.035, 0.034), MAT_NEON_CYAN, receiver_grp, bevel=0.0005)
add_box("CyanAccentR", (0.003, 0.090, 0.0035), ( 0.0268, -0.025, 0.034), MAT_NEON_CYAN, receiver_grp, bevel=0.0005)
# Fire selector switch + amber live-fire indicator LED on left side
add_cyl("SelectorDial", 0.007, 0.007, 0.008, 12, (-0.023, -0.048, -0.014), MAT_TITANIUM, receiver_grp, rot=(0, math.pi/2, 0))
add_box("SelectorLever", (0.005, 0.018, 0.005), (-0.026, -0.041, -0.010), MAT_TITANIUM, receiver_grp, rot=(0.45, 0, 0), bevel=0.001)
add_box("LiveIndicatorLED", (0.002, 0.006, 0.004), (-0.024, -0.030, -0.006), MAT_NEON_AMBER, receiver_grp, bevel=0.0004)
# Receiver hex takedown pins
for py in (-0.072, 0.078):
    add_cyl(f"Pin_{py:.2f}", 0.0045, 0.0045, 0.048, 12, (0, py, -0.012), MAT_TITANIUM, receiver_grp, rot=(0, math.pi/2, 0), bevel=0.0006)

# ================= 2. DIEGETIC AMMO COUNTER MODULE (LEFT REAR) =================
# Mounted cleanly facing backward toward the player (-Y in Blender -> +Z toward camera in Three.js!)
ammo_pod = new_empty("AmmoCounterPod", receiver_grp, loc=(-0.032, -0.055, 0.036), rot=(0.0, 0.0, 0.18))
add_box("AmmoBezel", (0.030, 0.018, 0.024), (0, 0, 0), MAT_GUNMETAL, ammo_pod, bevel=0.002)
# Clean planar quad facing straight back (-Y) with exact 0..1 UVs for live CanvasTexture!
bm_scr = bmesh.new()
v1 = bm_scr.verts.new((-0.012, -0.010, -0.0085))
v2 = bm_scr.verts.new(( 0.012, -0.010, -0.0085))
v3 = bm_scr.verts.new(( 0.012, -0.010,  0.0085))
v4 = bm_scr.verts.new((-0.012, -0.010,  0.0085))
f_scr = bm_scr.faces.new((v1, v2, v3, v4))
uv_l = bm_scr.loops.layers.uv.verify()
uvs = [(0, 0), (1, 0), (1, 1), (0, 1)]
for loop, uv in zip(f_scr.loops, uvs):
    loop[uv_l].uv = uv
mesh_scr = bpy.data.meshes.new("AmmoScreen")
bm_scr.to_mesh(mesh_scr)
bm_scr.free()
obj_scr = bpy.data.objects.new("AmmoScreen", mesh_scr)
bpy.context.scene.collection.objects.link(obj_scr)
obj_scr.data.materials.append(MAT_AMMO_SCR)
obj_scr.parent = ammo_pod
obj_scr.location = (0.0, 0.0, 0.0)

# ================= 3. FULL-LENGTH MACHINED PICATINNY TOP RAIL =================
add_box("TopRailBase", (0.024, 0.43, 0.009), (0.0, 0.145, 0.050), MAT_TITANIUM, receiver_grp, bevel=0.0015)
for i in range(26):
    ry = -0.055 + i * 0.016
    add_box(f"RailTooth_{i}", (0.026, 0.009, 0.006), (0.0, ry, 0.0555), MAT_GUNMETAL, receiver_grp, bevel=0.001, segs=1)

# ================= 4. M-LOK VENTED HANDGUARD / SHROUD =================
add_box("HandguardCore", (0.044, 0.255, 0.046), (0.0, 0.255, 0.020), MAT_CARBON, receiver_grp, bevel=0.006, segs=3, taper_z=0.92)
add_box("HandguardUpperShroud", (0.036, 0.245, 0.016), (0.0, 0.252, 0.043), MAT_GUNMETAL, receiver_grp, bevel=0.003)
add_box("HandguardLowerRail", (0.024, 0.220, 0.011), (0.0, 0.245, -0.006), MAT_TITANIUM, receiver_grp, bevel=0.002)
# Recessed side cooling ribs / M-LOK armor fins
for i in range(5):
    vy = 0.165 + i * 0.042
    for side in (-1, 1):
        add_box(f"VentRib_{side}_{i}", (0.006, 0.026, 0.014), (side * 0.023, vy, 0.022), MAT_TITANIUM, receiver_grp, bevel=0.0015, segs=1)
        add_box(f"VentSlot_{side}_{i}", (0.004, 0.020, 0.007), (side * 0.0235, vy, 0.022), MAT_RUBBER, receiver_grp, bevel=0.0005, segs=1)
# Front tactical laser/PEQ module mounted on right rail (BO4 signature silhouette!)
peq_grp = new_empty("LaserModule", receiver_grp, loc=(0.034, 0.305, 0.024))
add_box("PeqBody", (0.022, 0.072, 0.026), (0, 0, 0), MAT_POLYMER, peq_grp, bevel=0.003)
add_cyl("PeqLens", 0.0065, 0.0065, 0.012, 16, (0.003, 0.038, 0.003), MAT_TITANIUM, peq_grp, rot=(math.pi/2, 0, 0))
add_cyl("PeqEmitter", 0.0035, 0.0035, 0.004, 12, (0.003, 0.043, 0.003), MAT_NEON_CYAN, peq_grp, rot=(math.pi/2, 0, 0))
add_box("PeqStatus", (0.004, 0.008, 0.004), (0.0, -0.035, 0.008), MAT_NEON_CYAN, peq_grp, bevel=0.0005)

# ================= 5. FLUTED BARREL & TACTICAL COMPENSATOR =================
add_cyl("OuterBarrel", 0.0115, 0.0105, 0.24, 24, (0.0, 0.38, 0.024), MAT_GUNMETAL, receiver_grp, rot=(math.pi/2, 0, 0), bevel=0.0008)
add_cyl("GasBlock", 0.015, 0.014, 0.034, 12, (0.0, 0.388, 0.026), MAT_TITANIUM, receiver_grp, rot=(math.pi/2, 0, 0), bevel=0.002)
add_cyl("BarrelBore", 0.0062, 0.0062, 0.04, 16, (0.0, 0.515, 0.024), MAT_RUBBER, receiver_grp, rot=(math.pi/2, 0, 0), bevel=0.0003)
# Aggressive twin-port tactical compensator / muzzle brake
add_box("CompensatorBody", (0.026, 0.068, 0.024), (0.0, 0.502, 0.024), MAT_TITANIUM, receiver_grp, bevel=0.0035, segs=2)
for my in (0.486, 0.508):
    add_box(f"CompSlot_{my:.3f}", (0.030, 0.010, 0.011), (0.0, my, 0.024), MAT_RUBBER, receiver_grp, bevel=0.0006, segs=1)
# Front flip-up iron sight (folded sleekly near muzzle)
add_box("FrontSightBase", (0.022, 0.030, 0.014), (0.0, 0.362, 0.061), MAT_GUNMETAL, receiver_grp, bevel=0.002)

# ================= 6. ERGONOMIC PISTOL GRIP, TRIGGER & ANGLED FOREGRIP =================
add_box("PistolGrip", (0.030, 0.046, 0.112), (0.0, -0.064, -0.082), MAT_RUBBER, receiver_grp, rot=(0.34, 0, 0), bevel=0.006, segs=3)
add_box("GripSpine",  (0.022, 0.018, 0.102), (0.0, -0.082, -0.084), MAT_CARBON, receiver_grp, rot=(0.34, 0, 0), bevel=0.004)
add_box("TriggerGuardBottom", (0.016, 0.062, 0.007), (0.0, -0.012, -0.064), MAT_GUNMETAL, receiver_grp, bevel=0.0015)
add_box("TriggerGuardFront",  (0.016, 0.009, 0.028), (0.0,  0.018, -0.051), MAT_GUNMETAL, receiver_grp, rot=(-0.2, 0, 0), bevel=0.0015)
add_box("TriggerBlade", (0.006, 0.010, 0.026), (0.0, -0.022, -0.047), MAT_TITANIUM, receiver_grp, rot=(0.25, 0, 0), bevel=0.0015)

# Angled Tactical Foregrip (Maddox / ICR Grip II look!)
add_box("ForegripMount", (0.026, 0.095, 0.014), (0.0, 0.252, -0.015), MAT_GUNMETAL, receiver_grp, bevel=0.0025)
add_box("ForegripAngled",(0.028, 0.034, 0.072), (0.0, 0.252, -0.046), MAT_RUBBER, receiver_grp, rot=(-0.48, 0, 0), bevel=0.005, segs=2)
add_box("ForegripStop",  (0.026, 0.016, 0.036), (0.0, 0.292, -0.032), MAT_TITANIUM, receiver_grp, rot=(0.25, 0, 0), bevel=0.003)

# ================= 7. COLLAPSIBLE TACTICAL STOCK =================
add_cyl("BufferTube", 0.018, 0.018, 0.18, 20, (0.0, -0.175, 0.016), MAT_GUNMETAL, receiver_grp, rot=(math.pi/2, 0, 0), bevel=0.001)
add_box("StockBody",  (0.042, 0.155, 0.092), (0.0, -0.225, -0.002), MAT_POLYMER, receiver_grp, bevel=0.007, segs=3, taper_y=0.78)
add_box("StockCheek", (0.038, 0.125, 0.026), (0.0, -0.210, 0.040), MAT_CARBON, receiver_grp, bevel=0.006, segs=2)
add_box("StockButtpad",(0.040, 0.020, 0.105),(0.0, -0.305, -0.008), MAT_RUBBER, receiver_grp, bevel=0.004)

# ================= 8. ANIMATABLE BOLT CARRIER & CHARGING HANDLE =================
bolt_grp = new_empty("BoltCarrier", weapon_root, loc=(0.013, 0.038, 0.024))
add_box("BoltMesh", (0.015, 0.074, 0.022), (0, 0, 0), MAT_STEEL_BOLT, bolt_grp, bevel=0.002)
add_box("BoltGroove", (0.004, 0.034, 0.007), (0.007, 0.005, 0.0), MAT_GUNMETAL, bolt_grp, bevel=0.0005)

chg_grp = new_empty("ChargingHandle", weapon_root, loc=(-0.024, 0.115, 0.035))
add_box("ChgStem", (0.024, 0.012, 0.010), (-0.008, 0, 0), MAT_TITANIUM, chg_grp, bevel=0.0018)
add_box("ChgKnob", (0.012, 0.022, 0.014), (-0.022, -0.004, 0), MAT_RUBBER, chg_grp, rot=(0, 0, 0.25), bevel=0.0025)

# ================= 9. ANIMATABLE CURVED MAGAZINE WITH VISIBLE BRASS ROUNDS =================
mag_grp = new_empty("Magazine", weapon_root, loc=(0.0, 0.055, -0.075))
add_box("MagUpper", (0.026, 0.058, 0.088), (0, 0.0, 0.0), MAT_POLYMER, mag_grp, rot=(0.10, 0, 0), bevel=0.0035)
add_box("MagLower", (0.026, 0.056, 0.088), (0, 0.014, -0.074), MAT_POLYMER, mag_grp, rot=(0.24, 0, 0), bevel=0.0035)
add_box("MagBaseplate", (0.031, 0.064, 0.016), (0, 0.027, -0.118), MAT_TITANIUM, mag_grp, rot=(0.24, 0, 0), bevel=0.003)
# Translucent witness window showing stacked brass 5.56 rounds on both sides!
for k in range(5):
    kz = -0.018 - k * 0.013
    ky = 0.004 + k * 0.002
    add_cyl(f"BrassRound_{k}", 0.0046, 0.0046, 0.030, 12, (0.0, ky, kz), MAT_BRASS, mag_grp, rot=(0, math.pi/2, 0), bevel=0.0005)
add_box("MagAccent", (0.029, 0.008, 0.026), (0.0, 0.020, -0.092), MAT_NEON_CYAN, mag_grp, rot=(0.24, 0, 0), bevel=0.001)

# ================= 10. BO4 HOLOGRAPHIC REFLEX OPTIC (CENTER AT X=0, Z=0.098) =================
optic_grp = new_empty("OpticGroup", weapon_root, loc=(0.0, 0.042, 0.060))
# Riser mount + thumb screw (matte anodized black!)
add_box("OpticMount", (0.032, 0.070, 0.012), (0, 0, 0.004), MAT_POLYMER, optic_grp, bevel=0.002)
add_cyl("OpticThumbScrew", 0.007, 0.007, 0.009, 16, (-0.019, -0.010, 0.004), MAT_GUNMETAL, optic_grp, rot=(0, math.pi/2, 0))
# Slimmer BO4 ELO / Reflex Armored Frame (ultra-clean panoramic window for crisp ADS!)
add_box("OpticDeck",      (0.046, 0.064, 0.008), (0, 0.002, 0.012), MAT_POLYMER, optic_grp, bevel=0.002)
add_box("OpticLeftWall",  (0.0048, 0.042, 0.036), (-0.023, 0.004, 0.033), MAT_POLYMER, optic_grp, rot=(0, -0.05, 0), bevel=0.0014)
add_box("OpticRightWall", (0.0048, 0.042, 0.036), ( 0.023, 0.004, 0.033), MAT_POLYMER, optic_grp, rot=(0,  0.05, 0), bevel=0.0014)
add_box("OpticTopHood",   (0.048,  0.038, 0.0052),( 0.0,   0.004, 0.050), MAT_GUNMETAL, optic_grp, bevel=0.0018)
# Side brightness turret & protective ribs
add_cyl("OpticTurret", 0.006, 0.006, 0.008, 14, (0.026, -0.004, 0.024), MAT_TITANIUM, optic_grp, rot=(0, math.pi/2, 0))
add_box("OpticPowerLED", (0.0022, 0.005, 0.003), (-0.0258, -0.010, 0.020), MAT_NEON_CYAN, optic_grp, bevel=0.0004)

# Optic Glass Lens Quad (Exact plane centered at Z=0.033 inside OpticGroup)
bm_lens = bmesh.new()
lx, lz = 0.0205, 0.0165
v1 = bm_lens.verts.new((-lx, 0.006, 0.033 - lz))
v2 = bm_lens.verts.new(( lx, 0.006, 0.033 - lz))
v3 = bm_lens.verts.new(( lx, 0.006, 0.033 + lz))
v4 = bm_lens.verts.new((-lx, 0.006, 0.033 + lz))
f_lens = bm_lens.faces.new((v1, v2, v3, v4))
uv_lens = bm_lens.loops.layers.uv.verify()
for loop, uv in zip(f_lens.loops, [(0,0), (1,0), (1,1), (0,1)]):
    loop[uv_lens].uv = uv
mesh_lens = bpy.data.meshes.new("OpticLens")
bm_lens.to_mesh(mesh_lens)
bm_lens.free()
obj_lens = bpy.data.objects.new("OpticLens", mesh_lens)
bpy.context.scene.collection.objects.link(obj_lens)
obj_lens.data.materials.append(MAT_OPTIC_LENS)
obj_lens.parent = optic_grp

# ================= 11. MUZZLE & EJECTION ANCHOR EMPTIES =================
new_empty("MuzzlePoint", weapon_root, loc=(0.0, 0.545, 0.024))
new_empty("EjectPoint",  weapon_root, loc=(0.030, 0.036, 0.026))

# ================= 12. ARTICULATED FIRST-PERSON TACTICAL HANDS & ARMS =================
# Right Arm (grips pistol grip & trigger)
right_arm = new_empty("RightArm", weapon_root, loc=(0.0, -0.064, -0.082))
add_box("R_Palm", (0.046, 0.056, 0.062), (0.014, -0.010, -0.006), MAT_GLOVE, right_arm, rot=(0.34, 0, -0.12), bevel=0.009, segs=3)
add_box("R_KnuckleGuard", (0.014, 0.042, 0.044), (0.034, 0.002, -0.002), MAT_ARMOR_KN, right_arm, rot=(0.34, 0, -0.12), bevel=0.004)
# Wrapped fingers on pistol grip + index finger resting on trigger!
for idx, fz in enumerate((0.012, -0.006, -0.024)):
    add_box(f"R_Finger_{idx}", (0.044, 0.022, 0.014), (0.002, 0.018, fz), MAT_GLOVE, right_arm, rot=(0.32, 0, 0.15), bevel=0.005, segs=2)
add_box("R_TriggerFinger", (0.014, 0.046, 0.013), (0.018, 0.032, 0.029), MAT_GLOVE, right_arm, rot=(0.05, 0, 0.22), bevel=0.004)
add_box("R_Thumb", (0.016, 0.042, 0.016), (-0.022, 0.016, 0.026), MAT_GLOVE, right_arm, rot=(0.15, 0.25, -0.25), bevel=0.005)
# Wrist cuff & armored forearm extending back-right toward operator shoulder
add_cyl("R_WristCuff", 0.036, 0.039, 0.055, 16, (0.038, -0.075, -0.038), MAT_ARMOR_KN, right_arm, rot=(1.32, 0.0, -0.35), bevel=0.003)
add_cyl("R_Forearm",   0.042, 0.052, 0.34,  18, (0.095, -0.235, -0.115), MAT_SLEEVE, right_arm, rot=(1.32, 0.0, -0.35), bevel=0.004)

# Left Arm (grips angled foregrip; sleek matte armored sleeve & glove — zero bulbous wrist!)
left_arm = new_empty("LeftArm", weapon_root, loc=(-0.012, 0.238, -0.042))
add_box("L_Palm", (0.044, 0.064, 0.038), (-0.016, 0.008, -0.012), MAT_GLOVE, left_arm, rot=(0.12, 0.40, 0.18), bevel=0.007, segs=2)
add_box("L_KnuckleGuard", (0.038, 0.044, 0.012), (-0.020, 0.016, -0.028), MAT_ARMOR_KN, left_arm, rot=(0.12, 0.40, 0.18), bevel=0.003)
# Fingers cupping the rail & foregrip
for idx, fy in enumerate((0.032, 0.015, -0.002, -0.018)):
    add_box(f"L_Finger_{idx}", (0.038, 0.013, 0.014), (0.012, fy, -0.005), MAT_GLOVE, left_arm, rot=(0.1, -0.32, 0.1), bevel=0.004, segs=2)
add_box("L_Thumb", (0.015, 0.044, 0.014), (-0.024, 0.020, 0.020), MAT_GLOVE, left_arm, rot=(-0.14, 0.14, -0.20), bevel=0.004)
# Sleek tapered tactical cuff & matte sleeve extending back-left naturally
add_box("L_WristCuff", (0.052, 0.056, 0.046), (-0.044, -0.058, -0.028), MAT_ARMOR_KN, left_arm, rot=(0.32, 0.15, 0.46), bevel=0.008, segs=2)
add_box("L_WristWatch", (0.022, 0.034, 0.008), (-0.038, -0.052, -0.004), MAT_GUNMETAL, left_arm, rot=(0.2, 0.35, 0.45), bevel=0.002)
add_box("L_WatchGlow",  (0.014, 0.022, 0.0025),(-0.037, -0.052,  0.001), MAT_NEON_CYAN, left_arm, rot=(0.2, 0.35, 0.45), bevel=0.0004)
add_box("L_Forearm",    (0.068, 0.38,  0.066), (-0.135, -0.225, -0.115), MAT_SLEEVE, left_arm, rot=(0.35, 0.12, 0.48), bevel=0.016, segs=2)

# Export GLB with modifiers applied (so EdgeSplit crisp hard-surface normals are baked in!)
bpy.ops.export_scene.gltf(
    filepath=OUT_GLB,
    export_format='GLB',
    export_yup=True,
    export_apply=True,
    export_normals=True,
    export_materials='EXPORT',
)
print("SUCCESSFULLY EXPORTED:", OUT_GLB)
