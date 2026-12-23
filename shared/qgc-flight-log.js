import { createMavlinkDecoder, telemetryFreshnessMs } from "./mavlink-telemetry.js";

const autopilots = { 3: "ArduPilot", 12: "PX4" };
const minTimestamp = 946684800000000n; // 2000-01-01 UTC
const maxTimestamp = 4102444800000000n; // 2100-01-01 UTC

/**
 * QGroundControl writes a big-endian Unix timestamp in microseconds before each frame.
 * @param {Uint8Array} bytes
 * @param {(point: [number, number]) => boolean} inParcel
 */
export function readGroundControlLog(bytes, inParcel = () => false) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let time = 0, first = null, last = null, previousHeartbeat = null;
  let vehicle = null, firmwareVersion = null, positions = 0, positionsInside = 0;
  let heartbeatGaps = 0, longestGapMs = 0, otherVehicle = false;
  const decode = createMavlinkDecoder(({ id, system, component, payload }) => {
    if (component !== 1) return;
    const autopilot = id === 0 ? autopilots[payload.getUint8(5)] : null;
    if (autopilot) {
      if (vehicle && (vehicle.system !== system || vehicle.autopilot !== autopilot)) {
        otherVehicle = true;
        return;
      }
      vehicle ??= { system, autopilot };
      first ??= time;
      last = time;
      if (previousHeartbeat !== null) {
        const gap = time - previousHeartbeat;
        if (gap >= telemetryFreshnessMs) {
          heartbeatGaps++;
          longestGapMs = Math.max(longestGapMs, gap);
        }
      }
      previousHeartbeat = time;
    }
    if (!vehicle || vehicle.system !== system) return;
    if (id === 148) {
      const version = payload.getUint32(16, true);
      if (version) firmwareVersion = [version >>> 24, (version >>> 16) & 255, (version >>> 8) & 255].join(".");
    }
    if (id === 33) {
      const lat = payload.getInt32(4, true) / 1e7, lon = payload.getInt32(8, true) / 1e7;
      if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || (!lat && !lon)) return;
      positions++;
      if (inParcel([lon, lat])) positionsInside++;
    }
  });

  let offset = 0;
  while (offset < bytes.length) {
    if (offset + 16 > bytes.length) throw new Error("TRUNCATED_LOG");
    const stamp = view.getBigUint64(offset);
    if (stamp < minTimestamp || stamp >= maxTimestamp) throw new Error("INVALID_LOG_TIMESTAMP");
    time = Number(stamp / 1000n);
    const start = offset + 8;
    const magic = bytes[start], payload = bytes[start + 1];
    if (magic !== 0xfd && magic !== 0xfe) throw new Error("INVALID_LOG_FRAME");
    const flags = magic === 0xfd ? bytes[start + 2] : 0;
    if (flags & ~1) throw new Error("INVALID_LOG_FRAME");
    const end = start + (magic === 0xfd ? 10 : 6) + payload + 2 + (flags & 1 ? 13 : 0);
    if (end > bytes.length) throw new Error("TRUNCATED_LOG");
    decode(bytes.subarray(start, end));
    offset = end;
  }
  if (!vehicle) throw new Error("NO_AUTOPILOT_HEARTBEAT");
  if (otherVehicle) throw new Error("MULTIPLE_AUTOPILOTS");
  return {
    ...vehicle, firmwareVersion, positions, positionsInside, heartbeatGaps, longestGapMs,
    firstHeartbeatAt: new Date(first).toISOString(), lastHeartbeatAt: new Date(last).toISOString(),
  };
}
