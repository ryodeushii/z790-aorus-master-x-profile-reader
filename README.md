# Z790 AORUS MASTER X Profile Reader

Inspect saved BIOS setup profiles from the **Gigabyte Z790 AORUS MASTER X** without rebooting into firmware setup. The reader runs offline and read-only. Browse decoded settings, compare two exports, or save the decoded data and original bytes as JSON.

![Terminal viewer showing the F12 Overview, including package power limits and the CPU voltage limit](docs/profile-reader-tui.png)

_The screenshot uses two synthetic, test-format profiles. The values illustrate the reader, not recommended BIOS settings._

## Install and run

Use Node.js 22 or later and pnpm 12.24.0, the version pinned in [`package.json`](package.json). From a checkout of this repository, install dependencies and build:

```sh
pnpm install --frozen-lockfile
pnpm run build
```

Open a saved BIOS setup profile export. Use an interactive terminal of at least **80 columns × 24 rows**.

```sh
pnpm start ./baseline.profile
```

To compare two exports, pass the baseline first and the newer profile second:

```sh
pnpm start ./baseline.profile ./adjusted.profile
```

Run `pnpm start --help` for CLI usage. The arguments shown above are paths to your own exports. Do not pass a BIOS update image.

## Supported profiles

| Layout                           |    File size | What the reader can show                                                     |
| -------------------------------- | -----------: | ---------------------------------------------------------------------------- |
| F12 (`8ARPT702`)                 | 11,611 bytes | Decoded CPU, memory, and platform settings, V/F reference, and all raw bytes |
| Known legacy layout (`8ARPT702`) | 14,512 bytes | Raw bytes only; no decoded settings                                          |

The reader checks the file size, header, and board marker. It rejects unsupported or incomplete files. Both files in a comparison must use the same layout. **Changes** shows decoded settings whose stored values differ. **Raw** can show changed 16-byte blocks, including differences outside mapped fields. Select a raw block to see the second profile's bytes for that block.

## Example readings

| Where    | Synthetic example                                     | Interpretation                                                          |
| -------- | ----------------------------------------------------- | ----------------------------------------------------------------------- |
| Overview | PL1 `180 W`, PL2 `215 W`, CPU voltage limit `1400 mV` | Separate stored limits, not measurements                                |
| Memory   | `XMP 1`, multiplier `64.00×`                          | `6400 MT/s` nominal at a 100 MHz reference clock, not the trained speed |
| Memory   | VDD A0 `1.325 V`                                      | Configured rail selection; the stored selector is `87`                  |
| V/F      | Point 8: `≈ −110 mV`                                  | An estimate from stored code `192` when V/F offset selection is active  |
| Changes  | PL1 `180 W → 165 W`                                   | Baseline on the left, second profile on the right                       |

## Viewer controls

| Input                                        | Action                                                                      |
| -------------------------------------------- | --------------------------------------------------------------------------- |
| `Tab` / `Shift+Tab` or `←` / `→`             | Switch pages                                                                |
| `[` / `]`                                    | Switch sections on grouped pages                                            |
| `↑` / `↓` or `k` / `j`                       | Move the selection                                                          |
| `PgUp` / `PgDn`; `g` / `G` or `Home` / `End` | Page through rows or jump to the first or last row                          |
| `/`, then type                               | Filter the current page; all search terms must match, regardless of case    |
| `Enter` or `Esc` while editing; `Esc` again  | Leave the search field and keep the filter; clear it when outside the field |
| `d` on Raw during a comparison               | Toggle between all blocks and changed blocks only                           |
| `?`; `q`                                     | Open help; quit from the main view                                          |

You can also click tabs, sections, rows, and buttons. Use the mouse wheel to scroll the list or section pane.

## Export JSON

Use `--json` to write to standard output without opening the viewer. Redirect the output to save it:

```sh
pnpm start --json ./baseline.profile > baseline.json
pnpm start --json ./baseline.profile ./adjusted.profile > comparison.json
```

A single export includes the filename, layout, total and mapped byte counts, decoded settings, and `rawBase64`. Each setting includes its group, section, firmware store, file-relative byte offset, width, stored number, and display value. Legacy exports have an empty `settings` array. With two profiles, the JSON also includes `secondProfile` and `comparison`, which contains before/after setting pairs and the zero-based file offsets of every changed byte.

`rawBase64` contains the complete original file, including bytes the reader cannot interpret. Base64 is not redaction. Review exports before sharing them.

## Schema and limits

The F12 field map in [`src/f12-fields.json`](src/f12-fields.json) comes from `Numeric` and `OneOf` entries in the firmware setup module's IFR (Internal Forms Representation). The source firmware SHA-256 recorded in [`src/profile.ts`](src/profile.ts) is `88d7ae77ba732b8d7835e5cafa386fca378da5d9841ca847173facc8cdaf1b2a`. The decoder adds two prompts omitted from the generated index: System Memory Multiplier and Internal VCCSA.

- The F12 schema maps 5,110 of 11,611 bytes. Unmapped bytes and unrecognized selector values should not be treated as decoded settings.
- The profile records saved settings, not live readings. A runtime memory frequency may not be stored, and some voltage selectors are shown as raw codes.
- V/F offsets marked `≈` use an estimated conversion. Their ratio anchors are an [i9-14900K reference](https://skatterbencher.com/2023/12/16/skatterbencher-67-intel-core-i9-14900k-overclocked-to-6200-mhz/), not a curve recovered from the profile or a guarantee for another CPU.
- The reader does not edit profiles, validate settings for use, or apply them to hardware. Other boards and firmware layouts are not supported.

## Development

```sh
pnpm test
pnpm run check
```

## License

The project's original code is available under the [MIT License](LICENSE). That license does not cover third-party firmware-derived data.
