"""Separate vision worker process. TypeScript owns the durable queue and publication."""
import os
from contextlib import contextmanager
import gc
from pathlib import Path
import sys
import threading
import time
from urllib.parse import urlsplit

from fastapi import FastAPI
import requests
import uvicorn

from model import work

role = os.environ.get("AGROMAX_VISION_ROLE", "both")
if role not in ("inspect", "infer", "train", "both"):
    raise ValueError("Invalid vision worker role")
host = os.environ.get("AGROMAX_VISION_API", "http://127.0.0.1:5173").rstrip("/")
if urlsplit(host).hostname not in ("127.0.0.1", "localhost", "::1"):
    raise ValueError("The local vision worker requires a loopback API")
token = os.environ["AGROMAX_VISION_WORKER_TOKEN"]
root = Path(os.environ["AGROMAX_LOCAL_OBJECT_DIR"]).resolve()
api = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
state = {"role": role, "status": "starting"}


def message(operation, data=None):
    response = requests.post(host + "/api/internal/vision/" + operation, json=data or {},
                             headers={"Authorization": "Bearer " + token}, timeout=35)
    response.raise_for_status()
    return response.json()


def heartbeat(job, stop):
    while not stop.wait(20):
        try:
            message("heartbeat", {"id": job["id"], "attempt": job["attempt"]})
        except requests.RequestException:
            # The server fences expired attempts even if this worker is still processing.
            continue


@contextmanager
def machine_lock():
    root.mkdir(parents=True, exist_ok=True)
    with (root / ".vision-compute.lock").open("a+b") as stream:
        stream.seek(0)
        if os.name == "nt":
            import msvcrt
            try:
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError:
                yield False
                return
            try:
                yield True
            finally:
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            try:
                fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                yield False
                return
            try:
                yield True
            finally:
                fcntl.flock(stream, fcntl.LOCK_UN)


def loop():
    from model_distribution import provision
    provisioned = False
    while True:
        try:
            time.sleep(1)
            with machine_lock() as held:
                if not held:
                    state.update(status="waiting-for-device")
                    continue
                if not provisioned:
                    try:
                        state.update(modelProvisioning=provision())
                    except Exception as error:
                        # Existing validated models are still usable during a CDN outage.
                        print("vision model provisioning failed: " + type(error).__name__, flush=True)
                        state.update(modelProvisioning="failed")
                    provisioned = True
                job = message("claim", {"role": role})["job"]
                if not job:
                    state.update(status="idle")
                    continue
                state.update(status="processing")
                stop = threading.Event()
                heartbeat_thread = threading.Thread(target=heartbeat, args=(job, stop), daemon=True)
                heartbeat_thread.start()
                context = {"id": job["id"], "attempt": job["attempt"]}
                try:
                    try:
                        outcome = work(job, root)
                    except ValueError as problem:
                        message("finish", {**context, "failure": str(problem)[:240], "retry": False})
                    except Exception as problem:
                        print("vision worker execution failed: " + type(problem).__name__, flush=True)
                        message("finish", {**context, "failure": "Python işçisi işlemi tamamlayamadı.", "retry": True})
                    else:
                        message("finish", {**context, **outcome})
                finally:
                    stop.set()
                    heartbeat_thread.join(timeout=1)
                    torch = sys.modules.get("torch")
                    if torch is not None and torch.cuda.is_initialized():
                        gc.collect()
                        torch.cuda.empty_cache()
        except (requests.RequestException, KeyError):
            state.update(status="waiting-for-queue")
            time.sleep(4)


@api.get("/health")
def health():
    return dict(state)


if __name__ == "__main__":
    threading.Thread(target=loop, daemon=True).start()
    uvicorn.run(api, host="127.0.0.1", port=int(os.environ.get("AGROMAX_VISION_HEALTH_PORT", "5194")),
                access_log=False)
