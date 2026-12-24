"""Trigger zones: what each collision volume or mission object is, from its property text.

A node's property text (UserDefine_Z) is a list of `KEY value` lines; its link name is the hash of
the mission it belongs to. The keys below are the ones the level packs' mission text uses to play
cutscenes and movies.
"""

# Keys that play a cutscene at a point of a mission.
MAP_KEYS = ("RTCSTART", "RTCPRESTART", "RTCRESTART", "RTCBEFOREMENUWIN", "RTCBEFOREMENULOSE",
            "RTCAFTERMENU", "RTCLAST", "RTCLOSE", "PLAYRTC")
# `RTC <scene>` is a volume's own cutscene (e.g. `RTC CO_J_MO5`; the scenes are registered in Rtc.tsc with
# PLAYER_MOVE): what the key does is inferred from that. The MPEG keys play a movie (Bink) at the same points
# as the matching RTC keys.
ZONE_KEY = "RTC"
MOVIE_KEYS = ("MPEGPRESTART", "MPEGBEFOREMENUWIN", "MPEGLAST")
# Keys of the other games. When they play is inferred from their names.
OTHER_KEYS = {
    # Ratatouille
    "RTCBEFORECLOSE": "before the mission closes",
    "RTCAFTERCLOSE": "after the mission closes",
    "RTCWIN": "when the mission is won",
    "RTCFAIL": "on failure",
    "RTCDREAMWIN": "when the dream world is won",
    "RTCDREAMLOSE": "when the dream world is lost",
    "MPEGSTART": "when the mission starts",
    "MPEGAFTERCLOSE": "after the mission closes",
    "MPEGAFTERRTCAFTERCLOSE": "after the cutscene that follows the mission",
    "MPEGBETWEENLEVELS": "between two levels",
    # Up
    "RTCTIMELOSE": "when the time runs out",
    "RTCINMISSION": "during the mission",
    "RTCCHASE": "during the chase",
    "RTCBEFOREMENUWINCHAMPMINI": "when the mini-game is won in a championship",
}
SCENE_KEYS = MAP_KEYS + (ZONE_KEY,) + MOVIE_KEYS + tuple(OTHER_KEYS)
FAIL_KEYS = ("RTCBEFOREMENULOSE", "RTCLOSE", "RTCRESTART", "RTCFAIL", "RTCDREAMLOSE", "RTCTIMELOSE")
START_KEYS = ("RTCSTART", "RTCPRESTART", "MPEGPRESTART", "MPEGSTART")
SCENE_WORD = {"RTCCHASE": 3}  # which word of the line names the scene, where it is not the second
WHEN = {
    "RTCSTART": "when the mission starts",
    "RTCPRESTART": "before the mission starts",
    "RTCRESTART": "when the mission restarts",
    "RTCBEFOREMENUWIN": "when the mission is won",
    "RTCBEFOREMENULOSE": "when the mission is lost",
    "RTCAFTERMENU": "after the mission menu",
    "RTCLAST": "at the end of the mission",
    "RTCLOSE": "on failure",
    "PLAYRTC": "when the object is used or touched",
    ZONE_KEY: "when the zone is reached (inferred)",
    "MPEGPRESTART": "before the mission starts",
    "MPEGBEFOREMENUWIN": "when the mission is won",
    "MPEGLAST": "at the end of the mission",
    **{key: when + " (inferred)" for key, when in OTHER_KEYS.items()},
}

# Legend groups, in display order.
CUTSCENE_ZONE = "Cutscene zone"
CUTSCENE_OBJECT = "Cutscene object"
MISSION_ZONE = "Mission zone"
MISSION_OBJECT = "Mission object"
SCRIPTED_VOLUME = "Volume with properties"
PLAIN_VOLUME = "Plain volume"
CATEGORIES = (CUTSCENE_ZONE, CUTSCENE_OBJECT, MISSION_ZONE, MISSION_OBJECT, SCRIPTED_VOLUME, PLAIN_VOLUME)


def keys(properties):
    return [line.split()[0].upper() for line in properties if line.split()]


def kind(key):
    """`movie` for the MPEG keys, `cutscene` for the others."""
    return "movie" if key.startswith("MPEG") else "cutscene"


def label(scene_list, mission, group):
    """The legend entry of a trigger: its first cutscene, else its first movie, else its mission, else its group."""
    for wanted in ("cutscene", "movie"):
        for entry in scene_list:
            if entry["kind"] == wanted:
                return entry["scene"] if wanted == "cutscene" else "Movie " + entry["scene"]
    return mission or group


def scenes(properties):
    """(key, scene) for every cutscene or movie a property list names."""
    found = []
    for line in properties:
        words = line.split()
        key = words[0].upper() if words else None
        if key in SCENE_KEYS and len(words) > SCENE_WORD.get(key, 1):
            found.append((key, words[SCENE_WORD.get(key, 1)].upper()))
    return found


def category(is_volume, properties, mission):
    """The legend group, or None for a node that is neither a volume nor tied to a mission or scene."""
    found = scenes(properties)
    if any(key == "PLAYRTC" for key, _ in found):
        return CUTSCENE_OBJECT
    if found:
        return CUTSCENE_ZONE if is_volume else MISSION_OBJECT
    if mission is not None:
        return MISSION_ZONE if is_volume else MISSION_OBJECT
    if not is_volume:
        return None
    return SCRIPTED_VOLUME if properties else PLAIN_VOLUME


def avoidability(key, scene, properties, mission, required):
    """How a route relates to this cutscene, in words. `required` is None when unknown."""
    if scene.startswith("DTH_") or key in FAIL_KEYS:
        return "fail or death: avoid by not failing"
    if key == "PLAYRTC":
        return "object: avoid if the route does not use it"
    if key == ZONE_KEY:
        return "zone: avoid if the route does not enter it (what the key does is inferred)"
    if required:
        return "required: story chain or level unlock"
    # Only a mission known to be optional: with `required` unknown the cutscene may be on the main route.
    if required is False and key in START_KEYS and "AUTOSTART" in keys(properties):
        return "plays as soon as the optional mission unlocks"
    if scene.startswith("COL_"):
        return "optional pickup: avoid by not collecting"
    if mission is None or required is None:
        return "unclassified: mission not resolved"
    return "optional mission: avoid if the route does not complete it"
