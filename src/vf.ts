const FIRST_POINT = 0x1119;
// Published i9-14900K factory anchors (not inferred from the profile):
// https://skatterbencher.com/2023/12/16/skatterbencher-67-intel-core-i9-14900k-overclocked-to-6200-mhz/
const anchors = [8, 14, 24, 34, 43, 51, 56, 58, 60, 60, 60] as const;

export function vfPoint(offset: number) {
  const index = (offset - FIRST_POINT) / 2;
  if (!Number.isInteger(index) || index < 0 || index >= anchors.length) return;
  const anchor = anchors[index];
  const previous = anchors[index - 1];
  const next = anchors[index + 1];
  const low = previous === undefined ? anchor : Math.min(anchor, previous + 1);
  const high = next === undefined ? anchor : Math.max(anchor, next - 1);
  return {
    point: index + 1,
    anchor,
    low,
    high,
    shared: previous === anchor || next === anchor,
  };
}

// 302 is reported as zero on this profile; a 1 mV/code slope is a working
// interpretation, not a confirmed firmware conversion. Never interpret raw zero.
export function estimatedOffset(raw: number): string {
  if (raw === 0 || Math.abs(raw - 302) > 500) return `Raw ${raw}`;
  const mv = raw - 302;
  const sign = mv < 0 ? "−" : mv > 0 ? "+" : "";
  return `≈ ${sign}${Math.abs(mv)} mV`;
}
