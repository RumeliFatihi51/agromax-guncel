"""Commercial dataset provenance policy, shared with the bundle verifier."""
PUBLIC_PRETRAINING = {"WeedsGalore":("weed","CC-BY-4.0"), "GWHD2021":("wheat_head","CC-BY-4.0"),
                      "FloodNet":("flood","CDLA-Permissive-1.0"), "NWRD":("disease","CC-BY-4.0"),
                      "MaizeWaterStress2025":("stress","CC-BY-4.0"),
                      "MaizeCommonRust2025":("disease","CC-BY-4.0"),
                      "MatchPlant":("emergence","CC-BY-4.0"),
                      "UAVMultiCrop":("emergence","CC-BY-4.0"),
                      "NWRD-PSNC":("disease","CC-BY-4.0")}

def pretraining_source(spec, task):
    if spec.get("scope") != "public_pretraining":
        return False
    if PUBLIC_PRETRAINING.get(spec.get("dataset_id")) != (task, spec.get("license")) or spec.get("format") not in ("folders","coco"):
        raise ValueError("Public pretraining source or license is not admitted.")
    return True


def validate_commercial_source(spec,task):
    identity=" ".join(str(spec.get(key,"")) for key in ("format","dataset_id","license","source")).lower()
    prohibited=("msdd","cropandweed","agriculture-vision","agriculture_vision","cc-by-nc","cc by-nc","cc by nc")
    if any(name in identity for name in prohibited):
        raise ValueError("Restricted data is not allowed in the commercial cloud training path.")
    if pretraining_source(spec,task):
        return
    license_id=spec.get("license")
    allowed={"CC-BY-4.0","CC0-1.0","CDLA-Permissive-1.0","Apache-2.0","MIT","owner-authorized"}
    if license_id not in allowed or not isinstance(spec.get("source"),str) or not spec["source"].strip():
        raise ValueError("A commercial license or documented owner authorization and source are required.")
