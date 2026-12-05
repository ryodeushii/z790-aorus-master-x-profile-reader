import { Box, Text, useApp, useInput, useWindowSize } from "ink";
import { useMemo, useState } from "react";
import {
  type compareProfiles,
  type Profile,
  type Setting,
  terminalText,
  tuningSettings,
} from "./profile.js";

const ACCENT = process.env.NO_COLOR === undefined ? "#d2a35f" : undefined;
const BYTE_ROW = 16;
const pages = [
  "Overview",
  "CPU",
  "Memory",
  "Platform",
  "Raw",
  "Changes",
] as const;
type Page = (typeof pages)[number];
type ViewRow = {
  id: string;
  name: string;
  value: string;
  detail: string;
  search: string;
};
type Comparison = ReturnType<typeof compareProfiles>;

const hex = (value: number, digits = 4) =>
  value.toString(16).padStart(digits, "0");

function settingRow(setting: Setting, previous?: Setting): ViewRow {
  const { name, section, offset, raw, width, store } = setting;
  const value = previous
    ? `${previous.value} → ${setting.value}`
    : setting.value;
  return {
    id: `${offset}/${width}/${name}`,
    name: terminalText(name),
    value: terminalText(value),
    detail: `${terminalText(section)} · ${store} · 0x${hex(offset)} · ${width} B · stored ${raw}`,
    search:
      `${name} ${section} ${store} 0x${hex(offset)} ${value}`.toLowerCase(),
  };
}

function rawRows(
  profile: Profile,
  second?: Profile,
  changes?: readonly number[],
): ViewRow[] {
  const offsets = changes
    ? [...new Set(changes.map((offset) => offset - (offset % BYTE_ROW)))]
    : Array.from(
        { length: Math.ceil(profile.bytes.length / BYTE_ROW) },
        (_, index) => index * BYTE_ROW,
      );
  return offsets.map((offset) => {
    const first = profile.bytes.subarray(offset, offset + BYTE_ROW);
    const last = second?.bytes.subarray(offset, offset + BYTE_ROW);
    const address = `0x${hex(offset)}`;
    const bytes = [...first].map((value) => hex(value, 2)).join(" ");
    const ascii = Array.from(first, (byte) =>
      byte >= 32 && byte < 127 ? String.fromCharCode(byte) : ".",
    ).join("");
    const otherBytes = last
      ? [...last].map((value) => hex(value, 2)).join(" ")
      : undefined;
    return {
      id: address,
      name: address,
      value: `${bytes.padEnd(47)}  ${ascii}`,
      detail: otherBytes
        ? `Second at ${address}: ${otherBytes}`
        : `${address}–0x${hex(offset + first.length - 1)} | ${first.length} bytes`,
      search: `${address} ${bytes} ${ascii}`.toLowerCase(),
    };
  });
}

export function Viewer({
  profile,
  second,
  comparison,
}: {
  profile: Profile;
  second?: Profile;
  comparison?: Comparison;
}) {
  const { exit } = useApp();
  const { columns, rows } = useWindowSize();

  const available: readonly Page[] =
    profile.layout === "legacy"
      ? comparison
        ? ["Overview", "Raw", "Changes"]
        : ["Overview", "Raw"]
      : comparison
        ? pages
        : pages.slice(0, -1);
  const [page, setPage] = useState<Page>("Overview");
  const [cursor, setCursor] = useState(0);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [help, setHelp] = useState(false);
  const [rawChanges, setRawChanges] = useState(false);
  const list = useMemo(() => {
    if (page === "Raw")
      return rawRows(
        profile,
        second,
        rawChanges ? comparison?.byteOffsets : undefined,
      );
    if (page === "Changes")
      return (
        comparison?.settings.map(({ before, after }) =>
          settingRow(after, before),
        ) ?? []
      );
    const settings =
      page === "Overview"
        ? tuningSettings(profile.settings)
        : profile.settings.filter((item) => item.group === page);
    return settings.map((item) => settingRow(item));
  }, [page, profile, second, comparison, rawChanges]);
  const matches = useMemo(() => {
    const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return terms.length
      ? list.filter((row) => terms.every((term) => row.search.includes(term)))
      : list;
  }, [list, query]);

  const viewport = Math.max(1, rows - 10);
  const selected = Math.min(cursor, Math.max(0, matches.length - 1));
  const start = Math.max(
    0,
    Math.min(selected - Math.floor(viewport / 2), matches.length - viewport),
  );
  const nameWidth = page === "Raw" ? 8 : Math.floor(columns * 0.6);
  const status = comparison
    ? `${comparison.settings.length} changed settings · ${comparison.byteOffsets.length} changed bytes`
    : `${profile.settings.length} settings · ${profile.coveredBytes}/${profile.bytes.length} bytes mapped`;

  useInput((input, key) => {
    if (help) {
      if (key.escape || input === "?" || key.return) setHelp(false);
      return;
    }
    if (searching) {
      if (key.return || key.escape) setSearching(false);
      else if (key.backspace || key.delete) {
        setQuery((value) => value.slice(0, -1));
        setCursor(0);
      } else if (
        !key.ctrl &&
        !key.meta &&
        !key.tab &&
        !key.upArrow &&
        !key.downArrow &&
        input
      ) {
        setQuery((value) => (value + terminalText(input)).slice(0, 100));
        setCursor(0);
      }
      return;
    }
    if (input === "q") exit();
    else if (input === "?") setHelp(true);
    else if (input === "/") setSearching(true);
    else if (key.escape) {
      setQuery("");
      setCursor(0);
    } else if (key.tab || key.leftArrow || key.rightArrow) {
      const direction = key.shift || key.leftArrow ? -1 : 1;
      setPage(
        available[
          (available.indexOf(page) + direction + available.length) %
            available.length
        ],
      );
      setQuery("");
      setCursor(0);
    } else if (page === "Raw" && comparison && input === "d") {
      setRawChanges((value) => !value);
      setCursor(0);
    } else if (key.upArrow || input === "k" || key.pageUp) {
      setCursor(Math.max(0, selected - (key.pageUp ? viewport : 1)));
    } else if (key.downArrow || input === "j" || key.pageDown) {
      setCursor(
        Math.min(
          Math.max(0, matches.length - 1),
          selected + (key.pageDown ? viewport : 1),
        ),
      );
    } else if (input === "g") setCursor(0);
    else if (input === "G") setCursor(Math.max(0, matches.length - 1));
  });

  if (columns < 80 || rows < 24)
    return <Text>Terminal too small. Resize to at least 80 × 24. q quit.</Text>;

  return (
    <Box flexDirection="column" width={columns}>
      <Text bold>
        PROFILE READER <Text dimColor> / Z790 AORUS MASTER X</Text>
      </Text>
      <Text wrap="truncate-end">
        {profile.name}
        {second ? ` → ${second.name}` : ""}
        <Text dimColor>
          {" "}
          · {profile.layout === "f12" ? "F12 layout" : "Legacy / raw only"}
        </Text>
      </Text>
      <Box marginTop={1} gap={2}>
        {available.map((item) => (
          <Text
            key={item}
            bold={page === item}
            inverse={page === item && !ACCENT}
            color={page === item ? ACCENT : undefined}
          >
            {page === item ? `[${item}]` : item}
          </Text>
        ))}
      </Box>
      <Text dimColor wrap="truncate-end">
        {status}
        {rawChanges && page === "Raw" ? " · changed blocks only" : ""}
      </Text>
      {help ? (
        <Box
          flexDirection="column"
          borderStyle="round"
          borderColor={ACCENT}
          paddingX={1}
          marginTop={1}
        >
          <Text bold>Keyboard</Text>
          <Text>Tab / Shift+Tab or ← / → Switch pages</Text>
          <Text>↑ / ↓ or j / k Move selection</Text>
          <Text>PgUp / PgDn · g / G Page or jump to first / last</Text>
          <Text>/ · Enter · Esc Search, apply, clear</Text>
          <Text>d Toggle changed blocks on Raw</Text>
          <Text>? · q Help, quit</Text>
          <Text dimColor>Esc closes this panel.</Text>
        </Box>
      ) : (
        <>
          <Text wrap="truncate-end" color={searching ? ACCENT : undefined}>
            /{query || (searching ? "" : " search")}
            {searching ? "▏" : ""}
          </Text>
          <Box flexDirection="column" height={viewport}>
            {matches.length === 0 ? (
              <Text dimColor>
                {query
                  ? "No matching rows."
                  : page === "Changes"
                    ? "No changes in decoded settings. See Raw for byte differences."
                    : "No decoded rows for this layout. See Raw."}
              </Text>
            ) : (
              matches.slice(start, start + viewport).map((row, index) => {
                const active = start + index === selected;
                return (
                  <Box key={row.id}>
                    <Box width={nameWidth} flexShrink={0}>
                      <Text
                        color={active ? ACCENT : undefined}
                        bold={active}
                        wrap="truncate-end"
                      >
                        {active ? "› " : "  "}
                        {row.name}
                      </Text>
                    </Box>
                    <Box flexGrow={1} flexBasis={0} minWidth={0}>
                      <Text bold={active} wrap="truncate-end">
                        {row.value}
                      </Text>
                    </Box>
                  </Box>
                );
              })
            )}
          </Box>
          <Text dimColor wrap="truncate-end">
            {matches[selected]?.detail ?? " "}
          </Text>
          <Text wrap="truncate-end">
            <Text color={ACCENT}>
              {matches.length ? selected + 1 : 0}/{matches.length}
            </Text>
            <Text dimColor>
              {" "}
              · Tab pages · ↑↓ select · / search · ? help · q quit
            </Text>
          </Text>
        </>
      )}
    </Box>
  );
}
