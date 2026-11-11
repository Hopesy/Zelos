# Fixed LibreDWG decoder

Current revision: `0.7.15-xdtrace-attr1-mask1-embedded1-eed1-constraint1`.
The added `constraint-group.patch` fixes R2007 version-2 ASSOC2DCONSTRAINTGROUP:
the node-id high-water mark and node count are distinct fields; each node has a
Unicode class name and a class-specific payload. Five verified node classes
are decoded completely. Data, string and handle boundaries are checked, and
unknown classes/versions return a nonzero status. Embind retains typed nodes,
dependency handles and the full raw constraint payload. The host validates the
graph and rejects pending evaluation. This is saved-geometry printing, not a
constraint solver. The source archive is unchanged; this patch, matching
WASM/JS, hash manifest and reproducible build recipe are shipped together.

Runtime uses `libredwg-web.js` and `libredwg-web.wasm` through `src/dwg.ts`. The npm package still provides its JS database model and converter. Nothing is changed in `node_modules`; there is no installed CAD, GUI or subprocess converter dependency.

Current revision is `0.7.15-xdtrace-attr1-mask1-embedded1-eed1-constraint1-app1`. `application-objects.patch` adds a narrow R2007 non-graphical object policy: VLO-VL signature -64512, flags 0 and ASCII serialized values are length-checked and retained with typed fields; TCH_DBCONFIG is explicitly ignored but its raw payload is archived. The exception is applied to each matching object only after successful common-field decoding, not to a drawing-wide error mask. Other classes, other error bits and malformed VLO payloads remain failures. The TS layer validates ownership, preserves SHA-256-scoped raw bytes and never executes AutoLISP.

Revision `0.7.15-xdtrace-attr1-mask1-embedded1-eed1` is based on MLightCAD/libredwg-web tag `v0.7.15`, commit `18588818df66d4258b83fda19aa40fd892cdf49d`. The first C patch removes an extra byte read at the end of R2010+ ATTRIB. That read caused native error 64 (`VALUEOUTOFBOUNDS`) and skipped common handles and STYLE. The corresponding ATTDEF byte is retained. R2000, R2004, R2007, R2010, R2013 and R2018 fixtures verify the actual instance STYLE, layer and attribute flags; an ATTRIB can override its ATTDEF font, so falling back to the definition is not valid.

The second patch reads MTEXT background scale as a bit-double (BD), including its struct and dynamic field metadata. Reading 1.5 as a BL shifted all subsequent fields and produced error 64. For R2018, either background fill or frame flags introduce these fields. The patch retains strict decode-status checking. Mask fixtures and independent physical geometry measurements cover the correction; the embedded MTEXT structure used by multiline attributes is a separate format and is not changed by this patch.

| File | Purpose |
| --- | --- |
| `libredwg-web.js`, `libredwg-web.wasm` | Built runtime decoder; both hashes checked before loading |
| `manifest.json` | Upstream commit, compiler image digest and source/patch/runtime hashes |
| `source.tar.gz` | Corresponding unpatched C source, headers, embind bindings and Autotools build inputs, including jsmn source/license |
| `attrib-tail.patch` | Minimal change to `src/dwg.spec` |
| `mtext-mask.patch` | MTEXT scale type and R2018 mask/frame presence condition, with matching struct/dynapi metadata |
| `embedded-mtext.patch` | Complete R2018 embedded MTEXT tail and nested common handles; consume outer TEXT STYLE before embedded handles, preserve full text/style/placement and attribute flags |
| `eed-binding.patch` | Fix embind EED iteration: one decoded tag per Dwg_Eed; size is section byte length, not data-array length. Retain continuation tags, flat brace tags and APPID boundaries; resolve UTF-8 APPID names and free allocated conversions |
| `constraint-group.patch` | R2007 node count/class dispatch, bounded stream consumption, typed node retention and embind graph archive; unknown classes remain unsupported |
| `application-objects.patch` | Strict VLO-VL payload parsing and explicit non-graphical Tianzheng configuration archive, with typed embind receipts |
| `object-recovery.patch` | Preserve per-object native errors, isolate bounded failed records only in source recovery mode, expose original and remaining status through embind |
| `Dockerfile`, `rebuild.mjs` | Build from the included source, export into a new directory and verify output hashes |
| `COPYING` | Upstream GPL v3 license; project declares GPL-3.0-or-later |

The source archive contains the tracked C build inputs from the pinned commit and jsmn commit `85695f3d5903b1cd5b4030efe50db3b4f5f3c928`, with LF endings and fixed archive timestamps. `.version` is `0.13.4-xdtrace-attr1`. Browser applications, sample drawings, Git history and prebuilt upstream binaries are excluded. The included source and patch are sufficient for the build below; they contain no user drawings or installed fonts. Retain this corresponding source, patch, build recipe and license when distributing the modified binary. The surrounding npm JS package remains governed by its own included license/source distribution.

From the repository root, with Docker available:

```text
node apps/recad/vendor/libredwg/rebuild.mjs NEW_OUTPUT_DIRECTORY
npm run recad:check
npm run recad:test
```

The build downloads the pinned Emscripten image and Autotools dependencies. The runtime needs no network. Rebuild does not overwrite this directory or update hashes automatically. A changed binary must be reviewed and retested before updating the manifest.

Default project tests use the self-created fixtures in `tests/fixtures/dwg-attributes`; they do not call AutoCAD. Upstream's full native `make check` suite is not claimed: this is a reader/WASM build tested through XDTrace's isolated worker, physical PDF measurements and Windows/Linux regressions. These fixtures do not certify every DWG entity or writer variant.

`dwg_read_file` status is retained. Strict mode rejects every nonzero native status. Source recovery mode uses `object-recovery.patch` to retain per-object errors and isolate only bounded unknown application records, failed HATCH/REGION leaves and BLOCKLOOKUPACTION metadata. Structural, CRC, section and other errors remain blocking. Failed records are excluded from conversion rather than treating partial native structs as valid geometry. Reports/print plans contain original/remaining status, object receipts, source hashes, decoder revision and WASM hash. Native errors are no longer lost when the object pool reallocates. Initial WASM memory is 64 MB with growth up to the existing 4 GB limit, instead of preallocating 1 GB per instance. `src/dwg.ts` separately normalizes lineweights to hundredths of a millimetre.

The EED correction follows the bundled C decoder's `dwg_decode_eed` structure and
`out_dxf.c` iteration. The original binding indexed `eed->data[j]` up to a byte
count, reading beyond the single decoded record and losing later tags. Legacy
MTEXT columns now retain the complete ACAD program. R2000–R2013 linked-column
fixtures independently verify width, height, child handles and geometry. Unknown
APPID handles are not silently assigned the name ACAD. This is not a claim that
every third-party application's custom EED payload has been semantically tested.
