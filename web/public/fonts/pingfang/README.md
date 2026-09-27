# Local PingFang webfonts

Source: user-provided `PingFangSC-main/woff2` (Regular, Medium, Semibold).
`SOURCE-LICENSE.txt` preserves the source repository's supplied notice.

The UI uses the `Zelos PingFang` family at weights 400, 500 and 600. Three UI
subsets total 296,104 bytes. Full original WOFF2 files remain as fallbacks for
arbitrary chat content outside the UI character set. They load only when needed;
no external font service is used. `font-display: swap` keeps text visible.

To regenerate after adding interface text, install `fonttools[woff]` and run from
the repository root:

```powershell
python scripts/prepare-fonts.py <path-to-PingFangSC-main>
```

Regeneration is optional for application builds; the generated fonts are checked in.
