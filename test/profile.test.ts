import assert from "node:assert/strict";
import { test } from "node:test";
import { compareProfiles, decodeProfile } from "../src/profile.js";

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
