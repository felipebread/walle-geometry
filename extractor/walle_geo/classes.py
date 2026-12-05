"""Engine class names. A pack stores only the hash of each object's class name."""
from .zouna_hash import hex8, zouna_hash

CLASS_NAMES = (
    "Node_Z", "Material_Z", "Bitmap_Z", "MeshData_Z", "Mesh_Z", "UserDefine_Z", "Animation_Z",
    "Sound_Z", "MaterialAnim_Z", "Surface_Z", "SurfaceDatas_Z", "AnimFrame_Z", "CollisionVol_Z",
    "LodData_Z", "Lod_Z", "LightData_Z", "Camera_Z", "Light_Z", "Skin_Z", "Skel_Z", "Rtc_Z",
    "Particles_Z", "ParticlesData_Z", "Spline_Z", "HFogData_Z", "HFog_Z", "Omni_Z",
    "MaterialObj_Z", "GameObj_Z", "World_Z", "Warp_Z", "Occluder_Z", "CameraZone_Z",
    "RotShape_Z", "RotShapeData_Z", "Flare_Z", "FlareData_Z", "Fonts_Z", "Graph_Z",
    "GenWorld_Z", "SubWorld_Z", "Binary_Z", "Txt_Z", "Points_Z", "Object_Z", "ObjectData_Z",
)
BY_HASH = {zouna_hash(name): name for name in CLASS_NAMES}

NODE = zouna_hash("Node_Z")
MESH = zouna_hash("Mesh_Z")
MATERIAL = zouna_hash("Material_Z")
BITMAP = zouna_hash("Bitmap_Z")
USER_DEFINE = zouna_hash("UserDefine_Z")
LOD = zouna_hash("Lod_Z")
SKIN = zouna_hash("Skin_Z")
SURFACE = zouna_hash("Surface_Z")
SPLINE = zouna_hash("Spline_Z")
# Objects shown as a point marker at their node: lights, fog, particles, flares, rotating sprites.
MARKER_CLASSES = {zouna_hash(name): name for name in ("Light_Z", "Omni_Z", "HFog_Z", "Particles_Z", "Flare_Z",
                                                      "RotShape_Z")}
COLLISION_VOLUME = zouna_hash("CollisionVol_Z")
MATERIAL_ANIM = zouna_hash("MaterialAnim_Z")
# The sky: one per level pack; its link list names the nodes the game draws around the camera.
WARP = zouna_hash("Warp_Z")


def class_name(class_hash):
    """The class name, or `?xxxxxxxx` for a hash that is not in the list."""
    return BY_HASH.get(class_hash) or "?" + hex8(class_hash)
