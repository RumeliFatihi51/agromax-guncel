"""One isolated ArduCopter SITL process per rehearsal. NDJSON event output."""
import json
import math
import os
from pathlib import Path
import secrets
import socket
import struct
import subprocess
import sys
import time
from pymavlink.dialects.v20 import ardupilotmega as mav


def emit(kind, **data):
    print(json.dumps({"kind": kind, **data}, allow_nan=False), flush=True)


class Link:
    def __init__(self, stream, system, telemetry):
        self.stream = stream
        self.system = system
        self.telemetry = telemetry
        self.mav = mav.MAVLink(self, srcSystem=255, srcComponent=190)
        self.mav.robust_parsing = True
        self.next_heartbeat = 0

    def write(self, packet):
        self.stream.sendall(packet)

    def messages(self, deadline):
        while time.monotonic() < deadline:
            if time.monotonic() >= self.next_heartbeat:
                self.mav.heartbeat_send(6, 8, 0, 0, 4)
                self.next_heartbeat = time.monotonic() + 0.4
            try:
                data = self.stream.recv(65536)
            except socket.timeout:
                continue
            if not data:
                raise RuntimeError("Sanal uçuş motorunun bağlantısı kapandı.")
            for msg in self.mav.parse_buffer(data) or []:
                if msg.get_srcSystem() == self.system and msg.get_srcComponent() == 1:
                    self.telemetry.write(struct.pack(">Q", time.time_ns() // 1000) + msg.get_msgbuf())
                    yield msg

    def command(self, cmd, *values):
        self.mav.command_long_send(self.system, 1, cmd, 0, *values, *([0] * (7-len(values))))

    def upload(self, plan):
        lat, lon, alt = plan["home"]
        rows = [{"params":[0,0,0,0,lat,lon,alt],"command":16,"frame":0}, *plan["items"]]
        self.mav.mission_count_send(self.system, 1, len(rows), 0)
        requested=set()
        for msg in self.messages(time.monotonic()+15):
            kind=msg.get_type()
            if kind == "MISSION_ACK":
                if msg.type == 0 and len(requested) == len(rows):
                    return
                raise RuntimeError("Uçuş yazılımı görev yüklemesini reddetti (kod %s)." % msg.type)
            if kind not in ("MISSION_REQUEST", "MISSION_REQUEST_INT") or msg.target_system != 255:
                continue
            i=msg.seq
            if not 0 <= i < len(rows):
                raise RuntimeError("Sanal motor geçersiz görev sırası istedi.")
            requested.add(i)
            row=rows[i]
            a,b,c,yaw,x,y,z=row["params"]
            self.mav.mission_item_int_send(self.system,1,i,row["frame"],row["command"],0,1,
                *[float("nan") if n is None else n for n in (a,b,c,yaw)],round((x or 0)*1e7),round((y or 0)*1e7),z or 0,0)
        raise RuntimeError("Sanal uçuş motoru görev yüklemesini onaylamadı.")


def connect(plan, exe, rawlog, settings):
    sysid=50+secrets.randbelow(150)
    with socket.socket(socket.AF_INET,socket.SOCK_STREAM) as listener, rawlog.open("w",encoding="utf-8") as log:
        listener.bind(("127.0.0.1",0))
        listener.listen(1)
        listener.settimeout(16)
        port=listener.getsockname()[1]
        param=rawlog.parent/"sim.parm"
        defaults=Path(exe).with_name("copter.parm").read_text(encoding="utf-8")
        param.write_text(defaults+"\nSIM_WIND_SPD %.2f\nSIM_WIND_DIR %.2f\n" % (settings["windMps"], settings["windFrom"]),encoding="utf-8")
        args=[exe,"--model","quad","--speedup","5","--sysid",str(sysid),"--home",",".join(map(str,plan["home"]+[0])),
             "--defaults",param.name,"--serial0",f"tcpclient:127.0.0.1:{port}","--base-port",str(port),
             "--serial1","none","--serial2","none"]
        child=subprocess.Popen(args,cwd=rawlog.parent,stdout=log,stderr=subprocess.STDOUT,
             creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        try:
            stream,_=listener.accept()
            with stream:
                stream.settimeout(0.2)
                with rawlog.with_name("telemetry.tlog").open("wb") as telemetry:
                    fly(Link(stream,sysid,telemetry),plan)
        finally:
            child.terminate()
            try:
                child.wait(timeout=3)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait(timeout=3)


def fly(link,plan):
    deadline=time.monotonic()+45
    gps=False
    healthy=False
    heartbeat=False
    last_notice=None
    for msg in link.messages(deadline):
        kind=msg.get_type()
        if kind=="HEARTBEAT" and msg.autopilot==3 and not heartbeat:
            heartbeat=True
            for index in [30,33,24,193,42,245,147]:
                link.command(511,index,150000 if index in (30,33) else 500000)
        if kind=="GPS_RAW_INT":
            gps=msg.fix_type>=3
        if kind=="EKF_STATUS_REPORT":
            healthy=bool(msg.flags&16) and bool(msg.flags&32)
        if kind=="STATUSTEXT":
            last_notice=msg.text
        if heartbeat and gps and healthy:
            break
    else:
        raise RuntimeError("Sanal aracın konum kestirimi hazır olmadı. "+(last_notice or ""))
    emit("stage",phase="upload")
    link.upload(plan)
    link.mav.set_mode_send(link.system,1,4)
    for msg in link.messages(time.monotonic()+5):
        if msg.get_type()=="HEARTBEAT" and msg.custom_mode==4:
            break
    else:
        raise RuntimeError("Sanal araç otomatik moda geçmedi.")
    next_arm=0
    for msg in link.messages(time.monotonic()+30):
        if time.monotonic()>=next_arm:
            link.command(400,1)
            next_arm=time.monotonic()+2
        if msg.get_type()=="HEARTBEAT" and msg.base_mode&128:
            break
        if msg.get_type()=="STATUSTEXT":
            last_notice=msg.text
            if msg.text.startswith(("PreArm","Arm:")):
                emit("notice",text=msg.text[:150])
    else:
        raise RuntimeError("Sanal araç uçuşa hazırlanamadı. "+(last_notice or ""))
    link.mav.set_mode_send(link.system,1,3)
    for msg in link.messages(time.monotonic()+6):
        if msg.get_type()=="HEARTBEAT" and msg.custom_mode==3:
            break
    else:
        raise RuntimeError("Sanal araç görevin AUTO aşamasına geçmedi.")
    link.command(300,0,0)
    emit("stage",phase="flying")
    first=None
    previous=-1
    position=0
    armed=True
    airborne=False
    reached=0
    furthest=0
    attitude=[0,0,0]
    voltage=None
    landing=False
    deadline=time.monotonic()+250
    for msg in link.messages(deadline):
        kind=msg.get_type()
        if kind=="HEARTBEAT":
            armed=bool(msg.base_mode&128)
        if kind=="EXTENDED_SYS_STATE":
            landing=msg.landed_state==1
        if kind=="ATTITUDE":
            attitude=[math.degrees(v) for v in (msg.roll,msg.pitch,msg.yaw)]
        if kind=="MISSION_CURRENT":
            position=msg.seq
            furthest=max(furthest,position)
        if kind=="MISSION_ITEM_REACHED":
            reached=max(reached,msg.seq)
            emit("waypoint",seq=msg.seq)
        if kind=="STATUSTEXT" and msg.severity <= 4:
            emit("notice",text=msg.text[:150])
        if kind=="BATTERY_STATUS" and 0<msg.voltages[0]<65535:
            voltage=sum(v for v in msg.voltages if 0<v<65535)/1000
        if kind=="GLOBAL_POSITION_INT":
            if first is None:
                first=msg.time_boot_ms
            elapsed=max(0,(msg.time_boot_ms-first)/1000)
            if elapsed>previous+0.18:
                previous=elapsed
                airborne=airborne or msg.relative_alt>2000
                emit("sample",t=elapsed,lat=msg.lat/1e7,lon=msg.lon/1e7,mslM=msg.alt/1000,
                     relativeM=msg.relative_alt/1000,speedMps=math.hypot(msg.vx,msg.vy)/100,
                     roll=attitude[0],pitch=attitude[1],yaw=attitude[2],seq=position,voltage=voltage)
        if airborne and landing and not armed:
            complete=max(reached,furthest)>=len(plan["items"])
            emit("finish",landed=True,completed=complete,maxReached=max(reached,furthest))
            return
    emit("finish",landed=landing and airborne,completed=False,maxReached=max(reached,position))


def main():
    if sys.platform != "win32":
        raise RuntimeError("Bu çalışma zamanı Windows ArduCopter paketi içindir.")
    payload=json.load(sys.stdin)
    connect(payload["plan"],sys.argv[1],Path(sys.argv[2]),payload["settings"])


if __name__=="__main__":
    try:
        main()
    except Exception as failure:
        emit("error",message=str(failure))
        sys.exit(1)
