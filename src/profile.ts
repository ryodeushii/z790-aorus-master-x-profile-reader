import schema from "./f12-fields.json" with { type: "json" };
import { estimatedOffset } from "./vf.js";

export type Group = "CPU" | "Memory" | "Platform";
type Format =
  | "number"
  | "choice"
  | "mv"
  | "milliohm100"
  | "watts"
  | "ratio"
  | "raw"
  | "memory-multiplier"
  | "live-memory-frequency";
type Field = [
  Group,
  string,
  string,
  string,
  number,
  1 | 2 | 4,
  Format,
  Record<string, string> | null,
];

// Firmware SHA-256: 88d7ae77ba732b8d7835e5cafa386fca378da5d9841ca847173facc8cdaf1b2a.
// Generated from IFR Numeric/OneOf forms in the F12 setup module; offsets are file-relative.
const fields: Field[] = [
  // These prompts have multiline help and were omitted from the generated index.
  [
    "Memory",
    "Advanced Frequency Settings",
    "System Memory Multiplier",
    "Setup",
    0xe00,
    2,
    "memory-multiplier",
    null,
  ],
  [
    "Memory",
    "DRAM Voltage Control",
    "Internal VCCSA",
    "Setup",
    0x10de,
    2,
    "number",
    null,
  ],
  ...(schema as Field[]),
];

// F12 selectors observed at their BIOS-displayed voltages: code 2 is the low
// end of each rail's range. The step varies by rail; this isn't live telemetry.
const railScales = new Map<
  number,
  readonly [minimumMv: number, stepMv: number, maximumMv: number]
>([
  ...[
    0x1148, 0x114a, 0x114c, 0x114e, 0x1152, 0x1154, 0x1156, 0x1158, 0x110d,
  ].map((offset) => [offset, [900, 5, 1800]] as const),
  ...[0x115c, 0x115e, 0x1160, 0x1162].map(
    (offset) => [offset, [1500, 5, 2000]] as const,
  ),
  [0x10eb, [800, 10, 1600]], // CPU VDD2
  [0x10de, [800, 10, 1500]], // System Agent
]);

function railVoltage(offset: number, raw: number): string | undefined {
  const scale = railScales.get(offset);
  if (!scale) return;
  const [minimum, step, maximum] = scale;
  const millivolts = minimum + (raw - 2) * step;
  return raw >= 2 && millivolts <= maximum
    ? `${(millivolts / 1000).toFixed(3)} V`
    : `Raw ${raw}`;
}
const layouts = {
  f12: { size: 11611, marker: 0x26e0, prefix: "6419232d113800" },
  legacy: { size: 14512, marker: 0x26e3, prefix: "64197838113800" },
} as const;
export const maxProfileSize = layouts.legacy.size;

export type Setting = {
  group: Group;
  section: string;
  name: string;
  store: string;
  offset: number;
  width: number;
  raw: number;
  value: string;
};

export type Profile = {
  readonly name: string;
  readonly layout: keyof typeof layouts;
  readonly bytes: Buffer;
  readonly settings: readonly Setting[];
  readonly coveredBytes: number;
};

export function terminalText(text: string): string {
  return Array.from(text, (char) => {
    const code = char.codePointAt(0) ?? 0;
    return code < 32 || (code >= 127 && code <= 159) ? " " : char;
  }).join("");
}

function displayValue(
  raw: number,
  format: Format,
  options: Record<string, string> | null,
): string {
  switch (format) {
    case "choice":
      return options?.[raw] || `Raw ${raw}`;
    case "mv":
      return raw ? `${raw} mV` : "Auto";
    case "milliohm100":
      return raw ? `${(raw / 100).toFixed(2)} mΩ` : "Auto";
    case "watts":
      return raw ? `${raw} W` : "Raw 0";
    case "ratio":
      return raw > 0 && raw < 255 ? `${raw}×` : `Raw ${raw}`;
    case "memory-multiplier":
      return raw ? `${(raw / 100).toFixed(2)}×` : "Auto";
    case "live-memory-frequency":
      return raw === 0xffff ? "Not stored (runtime)" : `Raw ${raw}`;
    case "raw":
      return `Raw ${raw}`;
    default:
      return String(raw);
  }
}

export function decodeProfile(bytes: Buffer, name: string): Profile {
  const layout = (Object.keys(layouts) as Profile["layout"][]).find((key) => {
    const definition = layouts[key];
    return (
      bytes.length === definition.size &&
      bytes.toString("hex", 0, 7) === definition.prefix &&
      bytes.toString("ascii", definition.marker, definition.marker + 8) ===
        "8ARPT702"
    );
  });
  if (!layout)
    throw new Error(`${name}: unsupported or incomplete 8ARPT702 profile`);
  const covered = new Uint8Array(bytes.length);
  const vfSelection = layout === "f12" && bytes[0x1118] === 1;
  const settings =
    layout === "f12"
      ? fields.map(
          ([group, section, label, store, offset, width, format, options]) => {
            const raw = bytes.readUIntLE(offset, width);
            covered.fill(1, offset, offset + width);
            return {
              group:
                offset === 0xdff || offset === 0xe02 || offset === 0xe16
                  ? "Memory"
                  : store === "SaSetup" && !/\bmemory\b/i.test(section)
                    ? "Platform"
                    : group,
              section,
              name: label,
              store,
              offset,
              width,
              raw,
              value:
                railVoltage(offset, raw) ??
                (format === "raw" && vfSelection
                  ? estimatedOffset(raw)
                  : displayValue(
                      raw,
                      offset === 0xe02
                        ? "live-memory-frequency"
                        : (section === "DDR5 Voltage Control" ||
                              section === "DRAM Voltage Control") &&
                            format === "number"
                          ? "raw"
                          : format,
                      options,
                    )),
            };
          },
        )
      : [];
  return {
    name,
    layout,
    bytes,
    settings,
    coveredBytes: covered.reduce((sum, byte) => sum + byte, 0),
  };
}

export function compareProfiles(before: Profile, after: Profile) {
  if (before.layout !== after.layout)
    throw new Error(
      "Cannot compare different profile layouts; view each separately.",
    );
  const settings = before.settings.flatMap((setting, index) => {
    const current = after.settings[index];
    return setting.raw === current.raw
      ? []
      : [{ before: setting, after: current }];
  });
  const byteOffsets: number[] = [];
  for (let offset = 0; offset < before.bytes.length; offset++) {
    if (before.bytes[offset] !== after.bytes[offset]) byteOffsets.push(offset);
  }
  return { settings, byteOffsets };
}

export function tuningSettings(settings: readonly Setting[]) {
  const offsets = [
    0xd37,
    0xd3b,
    0x1579,
    0x14ed,
    0x14f7,
    0x16ef,
    0xd2e,
    0xd2f,
    ...Array.from({ length: 8 }, (_, i) => 0xcf5 + 2 * i),
    ...Array.from({ length: 11 }, (_, i) => 0x1119 + 2 * i),
  ];
  const byOffset = new Map<number, Setting>();
  for (const setting of settings) {
    if (!byOffset.has(setting.offset)) byOffset.set(setting.offset, setting);
  }
  return offsets.flatMap((offset) => {
    const setting = byOffset.get(offset);
    return setting ? [setting] : [];
  });
}

export function memorySettings(settings: readonly Setting[]) {
  const first = [
    0xe00, 0xdff, 0xe02, 0xe16, 0x17d8, 0x17d7, 0x1146, 0x1148, 0x114a, 0x114c,
    0x114e, 0x1150, 0x1152, 0x1154, 0x1156, 0x1158, 0x115a, 0x115c, 0x115e,
    0x1160, 0x1162, 0x110d, 0x10eb, 0x10de,
  ];
  const ranks = new Map(first.map((offset, index) => [offset, index]));
  return settings
    .filter((row) => row.group === "Memory")
    .sort(
      (a, b) =>
        (ranks.get(a.offset) ?? first.length) -
        (ranks.get(b.offset) ?? first.length),
    );
}
