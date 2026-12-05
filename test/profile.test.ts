import assert from "node:assert/strict";
import { test } from "node:test";
import { mouseReports } from "../src/mouse.js";
import {
  compareProfiles,
  decodeProfile,
  memorySettings,
} from "../src/profile.js";
import { vfPoint } from "../src/vf.js";

function fixture(legacy = false) {
  const bytes = Buffer.alloc(legacy ? 14512 : 11611);
  Buffer.from(legacy ? "64197838113800" : "6419232d113800", "hex").copy(bytes);
  bytes.write("8ARPT702", legacy ? 0x26e3 : 0x26e0, "ascii");
  return bytes;
}

test("reads unequal PL1/PL2, voltage limit and raw V/F independently", () => {
  const bytes = fixture();
  bytes.writeUInt16LE(180, 0xd37);
  bytes.writeUInt16LE(215, 0xd3b);
  bytes.writeUInt16LE(1400, 0x1579);
  bytes.writeUInt16LE(302, 0x1129);
  const parsed = decodeProfile(bytes, "example");
  const shown = (offset: number) =>
    parsed.settings.find((row) => row.offset === offset)?.value;
  assert.equal(shown(0xd37), "180 W");
  assert.equal(shown(0xd3b), "215 W");
  assert.equal(shown(0x1579), "1400 mV");
  assert.equal(shown(0x1129), "Raw 302");
});

test("diff recognizes a named change without hiding unmapped byte changes", () => {
  const before = fixture();
  before.writeUInt16LE(230, 0xd37);
  const after = Buffer.from(before);
  after.writeUInt16LE(220, 0xd37);
  after[0x2d50] = 9;
  const result = compareProfiles(
    decodeProfile(before, "a"),
    decodeProfile(after, "b"),
  );
  assert.ok(
    result.settings.some(
      ({ before, after }) =>
        before.value === "230 W" && after.value === "220 W",
    ),
  );
  assert.deepEqual(result.byteOffsets, [0xd37, 0x2d50]);
});

test("recognizes known legacy files as raw-only and rejects mixed layouts", () => {
  const older = decodeProfile(fixture(true), "old");
  assert.equal(older.layout, "legacy");
  assert.equal(older.settings.length, 0);
  assert.throws(
    () => compareProfiles(older, decodeProfile(fixture(), "new")),
    /different profile layouts/,
  );
});

test("rejects truncated or unrelated files before decoding", () => {
  const file = fixture();
  assert.throws(
    () => decodeProfile(file.subarray(0, -1), "truncated"),
    /unsupported or incomplete/,
  );
  file.write("8ARPT703", 0x26e0);
  assert.throws(
    () => decodeProfile(file, "different board"),
    /unsupported or incomplete/,
  );
});

test("labels active V/F offsets as estimates and keeps the stored codes", () => {
  const bytes = fixture();
  bytes[0x1118] = 1;
  bytes.writeUInt16LE(192, 0x1127);
  bytes.writeUInt16LE(302, 0x1129);
  const settings = decodeProfile(bytes, "selection").settings;
  const eighth = settings.find((row) => row.offset === 0x1127);
  assert.equal(eighth?.value, "≈ −110 mV");
  assert.equal(eighth?.raw, 192);
  assert.equal(settings.find((row) => row.offset === 0x1129)?.value, "≈ 0 mV");
  assert.deepEqual(vfPoint(0x1127), {
    point: 8,
    anchor: 58,
    low: 57,
    high: 59,
    shared: false,
  });
  assert.deepEqual(vfPoint(0x112d), {
    point: 11,
    anchor: 60,
    low: 60,
    high: 60,
    shared: true,
  });
});

test("brings memory ratio, XMP, runtime speed and decoded voltages into Memory", () => {
  const bytes = fixture();
  bytes.writeUInt16LE(6400, 0xe00);
  bytes.writeUInt16LE(0xffff, 0xe02);
  bytes[0xdff] = 1;
  bytes.writeUInt16LE(87, 0x1148);
  bytes.writeUInt16LE(60, 0x115c);
  bytes.writeUInt16LE(60, 0x10eb);
  bytes.writeUInt16LE(50, 0x10de);
  const memory = memorySettings(decodeProfile(bytes, "memory").settings);
  assert.deepEqual(
    memory.slice(0, 3).map((row) => row.value),
    ["64.00×", "XMP 1", "Not stored (runtime)"],
  );
  const rail = (name: string) => memory.find((row) => row.name === name);
  assert.equal(rail("VDD A0 Voltage")?.value, "1.325 V");
  assert.equal(rail("VDD A0 Voltage")?.raw, 87);
  assert.equal(rail("VPP A0 Voltage")?.value, "1.790 V");
  assert.equal(rail("VDD2 CPU")?.value, "1.380 V");
  assert.equal(rail("Internal VCCSA")?.value, "1.280 V");
});

test("parses split mouse presses, wheel bursts and ignores releases or keyboard input", () => {
  const read = mouseReports();
  assert.deepEqual(read("q\x1b["), []);
  assert.deepEqual(read("<0;7;9M\x1b[<0;7;9m\x1b[<64;80;24M"), [
    { kind: "click", x: 6, y: 8 },
    { kind: "wheel-up", x: 79, y: 23 },
  ]);
  assert.deepEqual(read("\x1b[<65;4;5M\x1b[<65;0;1M\x1b[A"), [
    { kind: "wheel-down", x: 3, y: 4 },
  ]);
});
