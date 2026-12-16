import bpy
import bmesh
import os

SF_DIR = r"C:\Users\du-wa\.t3\userdata\providers\antigravity\ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32\antigravity-acp\brain\e734e109-7911-49ff-b3a3-4c8fbb763b20\scratch\sketchfab"
OUT_PATH = os.path.abspath(os.path.join("public", "assets", "models", "m4_fps.glb"))

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=os.path.join(SF_DIR, "m4_fps.glb"))

# 1. Remove stray Icosphere
for o in list(bpy.data.objects):
    if 'icosphere' in o.name.lower():
        bpy.data.objects.remove(o, do_unlink=True)

# 2. Convert every material cleanly to pure standard glTF 2.0 Metallic-Roughness Principled BSDF
# (eliminates deprecated KHR_materials_pbrSpecularGlossiness so Three.js loads all 2K textures!)
PBR_PRESETS = {
    'M4_D': (0.76, 0.36),             # Dark anodized aluminum & parkerized steel rifle body
    'Glove_D': (0.04, 0.74),          # Matte ballistic nylon & carbon-knuckle tactical glove
    'Hand_D': (0.0, 0.60),            # Realistic matte skin
    'Bullet5_56x45mm_D': (0.90, 0.24) # Polished brass casing & copper jacket
}

for mat in bpy.data.materials:
    nt = mat.node_tree
    if not nt:
        continue
    bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if not bsdf:
        continue

    # Find base color image & normal map image already imported by Blender
    base_img = None
    norm_img = None
    for n in nt.nodes:
        if n.type == 'TEX_IMAGE' and n.image:
            # Check downstream sockets
            for l in n.outputs['Color'].links:
                if l.to_node.type == 'NORMAL_MAP':
                    norm_img = n.image
                elif l.to_node.type == 'BSDF_PRINCIPLED' and l.to_socket.name == 'Base Color':
                    base_img = n.image
                elif l.to_node.type == 'MIX':
                    base_img = n.image

    # Rebuild ultra-clean standard glTF 2.0 Metallic-Roughness node tree!
    nt.nodes.clear()
    out_n = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf_n = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf_n.outputs['BSDF'], out_n.inputs['Surface'])

    met, rough = PBR_PRESETS.get(mat.name, (0.2, 0.5))
    bsdf_n.inputs['Metallic'].default_value = met
    bsdf_n.inputs['Roughness'].default_value = rough

    if base_img:
        tex_c = nt.nodes.new('ShaderNodeTexImage')
        tex_c.image = base_img
        tex_c.image.colorspace_settings.name = 'sRGB'
        nt.links.new(tex_c.outputs['Color'], bsdf_n.inputs['Base Color'])

    if norm_img:
        tex_n = nt.nodes.new('ShaderNodeTexImage')
        tex_n.image = norm_img
        tex_n.image.colorspace_settings.name = 'Non-Color'
        nmap = nt.nodes.new('ShaderNodeNormalMap')
        nmap.inputs['Strength'].default_value = 1.0
        nt.links.new(tex_n.outputs['Color'], nmap.inputs['Color'])
        nt.links.new(nmap.outputs['Normal'], bsdf_n.inputs['Normal'])

    print(f"Converted {mat.name}: base={base_img.name if base_img else None}, norm={norm_img.name if norm_img else None}, met={met}, rough={rough}")

# 3. Remove rear flip-up backup iron sight from Main_M4_D_0 so EOTech XPS2-1 sight picture is unobstructed!
arm = [o for o in bpy.data.objects if o.type == 'ARMATURE'][0]
bpy.context.scene.frame_set(240)
bpy.context.view_layer.update()
main_wm = arm.matrix_world @ arm.pose.bones['Main_j_049'].matrix
inv_main = main_wm.inverted()

m4_obj = bpy.data.objects['Main_M4_D_0']
deps = bpy.context.evaluated_depsgraph_get()
ev = m4_obj.evaluated_get(deps)
em = ev.to_mesh()
v_local = [inv_main @ (ev.matrix_world @ v.co) for v in em.vertices]
ev.to_mesh_clear()

bm = bmesh.new()
bm.from_mesh(m4_obj.data)
bm.verts.ensure_lookup_table()
bm.faces.ensure_lookup_table()

faces_to_del = []
for f in bm.faces:
    pts = [v_local[v.index] for v in f.verts]
    max_y = max(p.y for p in pts)
    min_y = min(p.y for p in pts)
    min_z = min(p.z for p in pts)
    max_z = max(p.z for p in pts)
    # Remove the rear peep-sight ring (Y > 5.90, Z in [-7.1, -6.05]) and tall rear sight wings (Y > 6.26, Z in [-9.0, -3.8])
    if (min_y > 5.90 and min_z > -7.15 and max_z < -6.05) or (max_y > 6.26 and min_z > -9.05 and max_z < -3.85):
        faces_to_del.append(f)

bmesh.ops.delete(bm, geom=faces_to_del, context='FACES')
bm.to_mesh(m4_obj.data)
bm.free()
print(f"Removed {len(faces_to_del)} rear backup iron-sight faces cleanly!")

# 4. Shift EVERY animation action's keyframes so each clip starts cleanly at frame 0.0!
def shift_fcurves(fcurves, offset):
    for fc in fcurves:
        for kp in fc.keyframe_points:
            kp.co.x -= offset
            kp.handle_left.x -= offset
            kp.handle_right.x -= offset
        fc.update()

for act in bpy.data.actions:
    start_f = act.frame_range[0]
    if abs(start_f) > 0.001:
        # Blender 5.x layered actions API (layers -> strips -> channelbags)
        if hasattr(act, 'layers') and len(act.layers) > 0:
            for layer in act.layers:
                for strip in layer.strips:
                    for bag in strip.channelbags:
                        shift_fcurves(bag.fcurves, start_f)
        elif hasattr(act, 'fcurves'):
            shift_fcurves(act.fcurves, start_f)
    print(f"Action {act.name}: shifted by -{start_f:.2f} -> new range {act.frame_range[0]:.2f}..{act.frame_range[1]:.2f}")

# Also align NLA tracks on the armature so glTF exporter exports every action cleanly from frame 0!
if arm.animation_data and arm.animation_data.nla_tracks:
    for trk in arm.animation_data.nla_tracks:
        for strip in trk.strips:
            if strip.action:
                dur = max(1.0, strip.action.frame_range[1] - strip.action.frame_range[0])
                strip.action_frame_start = 0.0
                strip.action_frame_end = dur
                strip.frame_start = 0.0
                strip.frame_end = dur

# Export standard glTF 2.0 Metallic-Roughness GLB with ALL 5 animations!
bpy.ops.export_scene.gltf(
    filepath=OUT_PATH,
    export_format='GLB',
    export_yup=True,
    export_normals=True,
    export_materials='EXPORT',
    export_animations=True,
    export_animation_mode='ACTIONS',
    export_nla_strips=False,
    export_optimize_animation_size=False,
)
print(f"EXPORTED CLEAN PBR M4 GLB: {OUT_PATH} ({os.path.getsize(OUT_PATH)/1024/1024:.2f} MB)")
