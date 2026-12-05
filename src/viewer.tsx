import {
  Box,
  type DOMElement,
  Text,
  useApp,
  useInput,
  useWindowSize,
} from "ink";
import { useMemo, useRef, useState } from "react";
import { hit, useMouse } from "./mouse.js";
import {
  type compareProfiles,
  memorySettings,
  type Profile,
  type Setting,
  terminalText,
  tuningSettings,
} from "./profile.js";
import { vfPoint } from "./vf.js";

const ACCENT = process.env.NO_COLOR === undefined ? "#d2a35f" : undefined;
const BYTE_ROW = 16;
const pages = [
  "Overview",
  "CPU",
  "V/F",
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
  category?: string;
  search: string;
};
type Comparison = ReturnType<typeof compareProfiles>;

const hex = (value: number, digits = 4) =>
  value.toString(16).padStart(digits, "0");

const prioritySections = [
  "Turbo ratios",
  "Power & current",
  "Internal VR Control",
  "AVX",
  "Speed & profiles",
  "DIMM voltages",
  "Controller voltages",
  "Advanced Memory Settings",
  "Boot",
  "Peripherals",
  "Miscellaneous Settings",
];

function settingCategory({ group, section, name, offset }: Setting) {
  if (group === "Memory") {
    if ([0xe00, 0xdff, 0xe02, 0xe16, 0x17d8, 0x17d7].includes(offset))
      return "Speed & profiles";
    if (section === "DDR5 Voltage Control") return "DIMM voltages";
    if (section === "DRAM Voltage Control") return "Controller voltages";
  }
  if (section === "Advanced CPU Settings") {
    if (/\bturbo.*\bratio|\bactive turbo ratios|\bper core limit/i.test(name))
      return "Turbo ratios";
    if (/\b(?:power|current) limits?\b/i.test(name)) return "Power & current";
    if (name.startsWith("AVX")) return "AVX";
  }
  return terminalText(section) || group;
}

function groupSections(rows: ViewRow[]) {
  const sections = new Map<string, ViewRow[]>();
  for (const row of rows) {
    const category = row.category ?? "Other";
    const list = sections.get(category);
    if (list) list.push(row);
    else sections.set(category, [row]);
  }
  const rank = (name: string) => {
    const index = prioritySections.indexOf(name);
    return index < 0 ? prioritySections.length : index;
  };
  return [...sections].sort(
    ([a], [b]) => rank(a) - rank(b) || a.localeCompare(b),
  );
}

function settingRow(
  setting: Setting,
  previous?: Setting,
  curve = false,
): ViewRow {
  const { name, section, offset, raw, width, store } = setting;
  const value = previous
    ? `${previous.value} → ${setting.value}`
    : setting.value;
  const point = curve ? vfPoint(offset) : undefined;
  const label = point ? `Point ${point.point} · ${point.anchor}× anchor` : name;
  const span = point
    ? point.low === point.high
      ? `${point.low}×`
      : `${point.low}–${point.high}×`
    : undefined;
  const detail = point
    ? `Affects ${span}${point.shared ? " · shared 60× anchor" : ""} · raw ${raw} at 0x${hex(offset)}`
    : offset === 0xe00 && raw > 0
      ? `${raw} MT/s nominal at 100 MHz · not the trained speed · 0x${hex(offset)}`
      : `${terminalText(section)} · ${store} · 0x${hex(offset)} · ${width} B · stored ${raw}`;
  const category = settingCategory(setting);
  return {
    id: `${offset}/${width}/${name}`,
    name: terminalText(label),
    value: terminalText(span ? `${value}  ·  affects ${span}` : value),
    detail,
    category,
    search:
      `${name} ${label} ${span ?? ""} ${section} ${category} ${store} 0x${hex(offset)} ${value}`.toLowerCase(),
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
  const [position, setPosition] = useState({ selected: 0, top: 0 });
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [help, setHelp] = useState(false);
  const [rawChanges, setRawChanges] = useState(false);
  const grouped =
    page === "CPU" ||
    page === "Memory" ||
    page === "Platform" ||
    page === "Changes";
  const [section, setSection] = useState<string>();
  const [sectionTop, setSectionTop] = useState(0);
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
    if (page === "V/F")
      return tuningSettings(profile.settings)
        .filter((item) => vfPoint(item.offset))
        .map((item) => settingRow(item, undefined, true));
    const settings =
      page === "Overview"
        ? tuningSettings(profile.settings)
        : page === "Memory"
          ? memorySettings(profile.settings)
          : profile.settings.filter((item) => item.group === page);
    return settings.map((item) => settingRow(item));
  }, [page, profile, second, comparison, rawChanges]);
  const filtered = useMemo(() => {
    const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return terms.length
      ? list.filter((row) => terms.every((term) => row.search.includes(term)))
      : list;
  }, [list, query]);

  const sections = useMemo(
    () => (grouped ? groupSections(filtered) : []),
    [grouped, filtered],
  );
  const currentSection =
    sections.find(([name]) => name === section) ??
    (query.trim() ? undefined : sections[0]);
  const matches = currentSection?.[1] ?? filtered;
  const viewport = Math.max(1, rows - (grouped ? 12 : 11));
  const sectionList =
    query.trim() && sections.length
      ? [
          [undefined, filtered.length] as const,
          ...sections.map(([name, list]) => [name, list.length] as const),
        ]
      : sections.map(([name, list]) => [name, list.length] as const);
  const sectionStart = Math.min(
    sectionTop,
    Math.max(0, sectionList.length - viewport),
  );
  const sectionWidth = Math.min(35, Math.max(23, Math.floor(columns / 4)));
  const last = Math.max(0, matches.length - 1);
  const maxTop = Math.max(0, matches.length - viewport);
  const clamp = (n: number, min: number, max: number) =>
    Math.min(Math.max(n, min), max);
  const visible = (pos: typeof position) => {
    const selected = clamp(pos.selected, 0, last);
    const top = clamp(
      pos.top,
      Math.max(0, selected - viewport + 1),
      Math.min(maxTop, selected),
    );
    return { selected, top };
  };
  const { selected, top: start } = visible(position);
  const reset = () => setPosition({ selected: 0, top: 0 });
  const select = (index: number) =>
    setPosition((previous) => visible({ selected: index, top: previous.top }));
  const move = (delta: number) =>
    setPosition((previous) => {
      const current = visible(previous);
      return visible({ selected: current.selected + delta, top: current.top });
    });
  const scroll = (delta: number) =>
    setPosition((previous) => {
      const current = visible(previous);
      const top = clamp(current.top + delta, 0, maxTop);
      return {
        top,
        selected: clamp(
          current.selected,
          top,
          Math.min(last, top + viewport - 1),
        ),
      };
    });
  const dataWidth = grouped ? columns - sectionWidth - 1 : columns;
  const nameWidth = page === "Raw" ? 8 : Math.floor(dataWidth * 0.58);
  const status = comparison
    ? `${comparison.settings.length} changed settings · ${comparison.byteOffsets.length} changed bytes`
    : `${profile.settings.length} settings · ${profile.coveredBytes}/${profile.bytes.length} bytes mapped`;

  const switchPage = (next: Page | ((previous: Page) => Page)) => {
    setPage(next);
    setQuery("");
    setSearching(false);
    setSection(undefined);
    setSectionTop(0);
    reset();
  };
  const clearSearch = () => {
    setQuery("");
    setSearching(false);
    setSection(undefined);
    setSectionTop(0);
    reset();
  };
  const toggleChanges = () => {
    setRawChanges((value) => !value);
    reset();
  };
  const chooseSection = (index: number) => {
    const entry = sectionList[index];
    if (!entry) return;
    setSection(entry[0]);
    setSearching(false);
    setSectionTop(
      Math.min(Math.max(sectionStart, index - viewport + 1), index),
    );
    reset();
  };
  const stepSection = (delta: number) => {
    const index = sectionList.findIndex(
      ([name]) => name === currentSection?.[0],
    );
    chooseSection(clamp(index + delta, 0, sectionList.length - 1));
  };
  const scrollSections = (delta: number) =>
    setSectionTop((previous) =>
      clamp(previous + delta, 0, Math.max(0, sectionList.length - viewport)),
    );
  const controls = useRef(
    new Map<string, { node: DOMElement; action: () => void }>(),
  );
  const listRef = useRef<DOMElement>(null);
  const sectionRef = useRef<DOMElement>(null);
  const button = (label: string, action: () => void, active = false) => (
    <Box
      key={label}
      ref={(node) => {
        if (node) controls.current.set(label, { node, action });
        else controls.current.delete(label);
      }}
    >
      <Text
        bold={active}
        inverse={active && !ACCENT}
        color={active ? ACCENT : undefined}
      >
        [{label}]
      </Text>
    </Box>
  );
  useMouse((event) => {
    if (event.kind === "click") {
      for (const { node, action } of controls.current.values()) {
        if (hit(node, event)) {
          action();
          return;
        }
      }
    }
    const folder = hit(sectionRef.current, event);
    if (folder && !help) {
      if (event.kind === "click") chooseSection(sectionStart + folder.row);
      else scrollSections(event.kind === "wheel-down" ? 3 : -3);
      return;
    }
    const item = hit(listRef.current, event);
    if (!item || help) return;
    if (event.kind === "click") {
      const index = start + item.row;
      if (index < matches.length) {
        setSearching(false);
        select(index);
      }
    } else scroll(event.kind === "wheel-down" ? 3 : -3);
  }, true);

  useInput((input, key) => {
    if (help) {
      if (key.escape || input === "?" || key.return) setHelp(false);
      return;
    }
    if (searching) {
      if (key.return || key.escape) setSearching(false);
      else if (key.backspace || key.delete) {
        setQuery((value) => value.slice(0, -1));
        setSection(undefined);
        setSectionTop(0);
        reset();
      } else if (
        !key.ctrl &&
        !key.meta &&
        !key.tab &&
        !key.upArrow &&
        !key.downArrow &&
        input
      ) {
        setQuery((value) => (value + terminalText(input)).slice(0, 100));
        setSection(undefined);
        setSectionTop(0);
        reset();
      }
      return;
    }
    if (input === "q") exit();
    else if (input === "?") setHelp(true);
    else if (input === "/") setSearching(true);
    else if (key.escape) clearSearch();
    else if (key.tab || key.leftArrow || key.rightArrow) {
      const direction = key.shift || key.leftArrow ? -1 : 1;
      switchPage(
        (previous) =>
          available[
            (available.indexOf(previous) + direction + available.length) %
              available.length
          ],
      );
    } else if (grouped && input === "[") stepSection(-1);
    else if (grouped && input === "]") stepSection(1);
    else if (page === "Raw" && comparison && input === "d") toggleChanges();
    else if (key.upArrow || input === "k" || key.pageUp)
      move(key.pageUp ? -viewport : -1);
    else if (key.downArrow || input === "j" || key.pageDown)
      move(key.pageDown ? viewport : 1);
    else if (input === "g" || key.home) select(0);
    else if (input === "G" || key.end) select(last);
  });

  if (columns < 80 || rows < 24)
    return (
      <Box flexDirection="column">
        <Text>Terminal too small. Resize to at least 80 × 24.</Text>
        {button("Quit", () => exit())}
      </Box>
    );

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
        {available.map((item) =>
          help ? (
            <Text key={item} dimColor>
              {item}
            </Text>
          ) : (
            button(item, () => switchPage(item), page === item)
          ),
        )}
      </Box>
      <Text dimColor wrap="truncate-end">
        {page === "V/F"
          ? "i9-14900K reference · ≈ offsets are estimated · raw codes below"
          : status}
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
          <Text bold>Controls</Text>
          <Text>
            Mouse: click tabs, rows and buttons; wheel scrolls the list.
          </Text>
          <Text>Tab / Shift+Tab or ← / → Switch pages</Text>
          <Text>
            [ / ] Previous or next section · wheel scrolls either pane
          </Text>
          <Text>↑ / ↓ or j / k Move selection</Text>
          <Text>PgUp / PgDn · g / G Page or jump to first / last</Text>
          <Text>/ · Enter · Esc Search, apply, clear</Text>
          <Text>d Toggle changed blocks on Raw</Text>
          <Text>? · q Help, quit</Text>
          {button("Close help", () => setHelp(false), true)}
        </Box>
      ) : (
        <>
          <Box gap={1}>
            {button(
              searching ? "Done" : "Search",
              () => setSearching(!searching),
              searching,
            )}
            {query ? button("Clear", clearSearch) : null}
            <Text wrap="truncate-end" color={searching ? ACCENT : undefined}>
              {query ||
                (searching
                  ? "Type to filter this tab"
                  : "Filter this tab by setting, value or offset")}
              {searching ? "▏" : ""}
            </Text>
          </Box>
          <Box>
            {grouped ? (
              <Box
                flexDirection="column"
                width={sectionWidth}
                flexShrink={0}
                borderStyle="single"
                borderTop={false}
                borderBottom={false}
                borderLeft={false}
                borderDimColor
              >
                <Box justifyContent="space-between" paddingRight={1}>
                  <Text bold>Sections</Text>
                  <Box gap={1}>
                    {button("↑", () => scrollSections(-viewport))}
                    {button("↓", () => scrollSections(viewport))}
                  </Box>
                </Box>
                <Box
                  ref={sectionRef}
                  flexDirection="column"
                  height={viewport}
                  paddingRight={1}
                >
                  {sectionList
                    .slice(sectionStart, sectionStart + viewport)
                    .map(([name, count]) => {
                      const active = name === currentSection?.[0];
                      return (
                        <Box key={name ?? ""} height={1} flexShrink={0}>
                          <Box flexGrow={1} flexBasis={0} minWidth={0}>
                            <Text
                              bold={active}
                              color={active ? ACCENT : undefined}
                              wrap="truncate-end"
                            >
                              {active ? "› " : "  "}
                              {name ?? "All matches"}
                            </Text>
                          </Box>
                          <Box
                            width={4}
                            flexShrink={0}
                            justifyContent="flex-end"
                          >
                            <Text dimColor>{count}</Text>
                          </Box>
                        </Box>
                      );
                    })}
                </Box>
              </Box>
            ) : null}
            <Box
              flexDirection="column"
              flexGrow={1}
              flexBasis={0}
              minWidth={0}
              paddingLeft={grouped ? 1 : 0}
            >
              {grouped ? (
                <Text bold wrap="truncate-end">
                  {currentSection?.[0] ??
                    (query ? "All matching settings" : "Settings")}
                </Text>
              ) : null}
              <Box ref={listRef} flexDirection="column" height={viewport}>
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
                        <Box
                          flexGrow={1}
                          flexBasis={0}
                          minWidth={0}
                          paddingLeft={1}
                        >
                          <Text bold={active} wrap="truncate-end">
                            {row.value}
                          </Text>
                        </Box>
                      </Box>
                    );
                  })
                )}
              </Box>
            </Box>
          </Box>
          <Text wrap="truncate-end">
            {matches[selected]
              ? `${matches[selected].name} · ${matches[selected].value}`
              : " "}
          </Text>
          <Text dimColor wrap="truncate-end">
            {matches[selected]?.detail ?? " "}
          </Text>
          <Box gap={1}>
            <Text color={ACCENT}>
              {matches.length ? selected + 1 : 0}/{matches.length}
            </Text>
            {button("First", () => select(0))}
            {button("PgUp", () => scroll(-viewport))}
            {button("PgDn", () => scroll(viewport))}
            {button("Last", () => select(last))}
            {page === "Raw" && comparison
              ? button(
                  rawChanges ? "Show all" : "Changed only",
                  toggleChanges,
                  rawChanges,
                )
              : null}
            {button("Help", () => setHelp(true))}
            {button("Quit", () => exit())}
          </Box>
        </>
      )}
    </Box>
  );
}
