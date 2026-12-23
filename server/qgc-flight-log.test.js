import test from "node:test";
import assert from "node:assert/strict";
import { readGroundControlLog } from "../shared/qgc-flight-log.js";
import { mavlinkPacket, telemetryPackets } from "./fixtures/mavlink.mjs";

const wrap = (frame, milliseconds) => {
  const date = Buffer.alloc(8);
  date.writeBigUInt64BE(BigInt(Date.UTC(2026, 11, 13) + milliseconds) * 1000n);
  return Buffer.concat([date, frame]);
};

test("QGroundControl telemetry reads firmware, parcel coverage and heartbeat gaps", () => {
  const [heartbeat, position] = telemetryPackets();
  const payload = Buffer.alloc(20);
  payload.writeUInt32LE(0x010f0200, 16);
  const flight = readGroundControlLog(Buffer.concat([
    wrap(heartbeat, 0), wrap(mavlinkPacket(148, payload), 10), wrap(position, 100),
    wrap(heartbeat, 8000),
  ]), ([lon, lat]) => lon === 27.5005 && lat === 38.5005);

  assert.equal(flight.autopilot, "PX4");
  assert.equal(flight.firmwareVersion, "1.15.2");
  assert.equal(flight.positions, 1);
  assert.equal(flight.positionsInside, 1);
  assert.equal(flight.heartbeatGaps, 1);
  assert.equal(flight.longestGapMs, 8000);
});

test("QGroundControl telemetry rejects truncated logs, invalid heartbeats and mixed vehicles", () => {
  const [heartbeat] = telemetryPackets({ version: 1 });
  const valid = wrap(heartbeat, 0);
  assert.equal(readGroundControlLog(valid).firmwareVersion, null);
  assert.throws(() => readGroundControlLog(valid.subarray(0, valid.length - 1)), /TRUNCATED_LOG/);
  const damaged = Buffer.from(valid);
  damaged[damaged.length - 1] ^= 1;
  assert.throws(() => readGroundControlLog(damaged), /NO_AUTOPILOT_HEARTBEAT/);
  assert.throws(() => readGroundControlLog(Buffer.concat([
    valid, wrap(telemetryPackets({system: 3})[0], 200),
  ])), /MULTIPLE_AUTOPILOTS/);
});
