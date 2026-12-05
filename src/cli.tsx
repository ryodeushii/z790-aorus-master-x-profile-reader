#!/usr/bin/env node
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { render } from "ink";
import {
  compareProfiles,
  decodeProfile,
  maxProfileSize,
  terminalText,
} from "./profile.js";
import { Viewer } from "./viewer.js";

const help = `Usage: z790-profile [--json] PROFILE [SECOND_PROFILE]

Open an offline viewer or export all decoded fields and original bytes as JSON.
With two profiles, compare settings and raw bytes. Only 8ARPT702 exports are accepted.
F12-layout settings are decoded; the older known layout is raw-only.
`;

function load(path: string) {
  const file = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = fstatSync(file);
    if (!info.isFile() || info.size > maxProfileSize)
      throw new Error("Not a supported profile file size or type.");
    const bytes = Buffer.alloc(maxProfileSize + 1);
    const length = readSync(file, bytes);
    return decodeProfile(
      bytes.subarray(0, length),
      terminalText(basename(path)),
    );
  } finally {
    closeSync(file);
  }
}

function exportProfile({
  name,
  layout,
  bytes,
  coveredBytes,
  settings,
}: ReturnType<typeof load>) {
  return {
    name,
    layout,
    totalBytes: bytes.length,
    coveredBytes,
    settings,
    rawBase64: bytes.toString("base64"),
  };
}

try {
  const { values, positionals } = parseArgs({
    options: {
      help: { type: "boolean", short: "h" },
      json: { type: "boolean" },
    },
    allowPositionals: true,
  });
  if (values.help) console.log(help.trimEnd());
  else {
    const [file, other, extra] = positionals;
    if (!file || extra) throw new Error(help.trimEnd());
    const profile = load(file);
    const second = other ? load(other) : undefined;
    const comparison = second ? compareProfiles(profile, second) : undefined;
    if (values.json) {
      const exported = exportProfile(profile);
      console.log(
        JSON.stringify(
          {
            ...exported,
            secondProfile: second ? exportProfile(second) : undefined,
            comparison,
          },
          null,
          2,
        ),
      );
    } else {
      if (!process.stdin.isTTY || !process.stdout.isTTY)
        throw new Error(
          "The viewer needs a terminal. Use --json for redirected output.",
        );
      const instance = render(
        <Viewer profile={profile} second={second} comparison={comparison} />,
        { alternateScreen: true, interactive: true },
      );
      await instance.waitUntilExit();
    }
  }
} catch (error) {
  console.error(
    terminalText(error instanceof Error ? error.message : String(error)),
  );
  process.exitCode = 1;
}
