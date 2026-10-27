# PDF / CAD inspection

Discover actual tool names and schemas before executing operations. In codemode, use `await searchTools("PDF inspect")`, then `await describeTool(name)` and `tools[name](args)` with the returned name and schema. The standalone `tool_search` is for direct model calls; it is absent from the script's `tools` object. Finish discovery before starting local commands or MCP calls. For independent operations use `Promise.allSettled` and inspect every result: an early script failure cancels pending calls. Do not invent MCP namespaces or assume a shell executable is installed. The connectors normally appear as **PDF 文档** and **CAD 图纸**. If disabled, unavailable or explicitly excluded, explain the missing capability before using a permitted alternative. Do not install an MCP package during a recognition run.

## PDF

1. `inspect(operation="inspect")`: page count, geometry, text-density signals and source hash.
2. `read`: select physical pages (one-based), `ocr=false`, `images="none"`, `transcript=false`, `download_asr_model=false`, and bounded `max_tokens`. Follow a continuation cursor when more text is needed. Required nullable arguments must follow the discovered schema.
3. `search`: search titles and drawing numbers; set `case_sensitive=false`, `whole_word=false`. Missing hits do not prove a page lacks a terminal strip: CAD-generated PDFs may encode Chinese titles as geometry or split glyphs.
4. `inspect(operation="render_page", include_image=true)`: inspect the actual returned image, then `extract_regions` for ambiguous titles, strip edges and cells. Read the returned coordinate convention/geometry; do not confuse image pixels, PDF coordinates and page-normalized coordinates. Preserve page rotation.
5. Each crop currently renders the full page first. Start at scale 1–1.5 and increase selectively. If pixel limits reject the request, calculate a fitting scale from page dimensions; do not repeatedly issue the same oversized render. Avoid requesting many high-resolution pages in one call.

Do not enable OCR/vision-provider setup or download additional models. The configured Zelos model performs visual recognition. Inspect mixed/scanned pages visually even if text extraction succeeds elsewhere.

## DWG / DXF

1. `dwg.list_roots` then `dwg.open_file(rootUri, relativePath)`. Use the returned `documentId` only in the same conversation/server session.
2. `dwg.list_render_views`: discover model space, layouts, viewports and their bounds. Choose the view containing the actual sheet; an empty model-space render does not prove an empty drawing.
3. `dwg.list_file_types` / `dwg.describe_type` before `dwg.query_objects`. Native type names can be `Dwg_Entity_TEXT`, not `TEXT`; use returned names. Query bounded pages and inspect text/MTEXT/INSERT relations rather than dumping every entity.
4. `dwg.render_view`: start with a full view, then pass `region.min/max` in CAD world coordinates for detail. Typical overview is 1600–2200 px; the upstream maximum is 4096 px per axis. Keep `renderedRegion` and image dimensions for coordinate mapping.
5. Read render warnings, unsupported entity counts, font fallbacks and skipped geometry. Compare native text with the actual image; do not fabricate missing Chinese labels, SHX characters or block contents.
6. Close documents with `dwg.close_file` when finished. After server restart or an expired document ID, reopen the original path; never borrow another task's ID. Each parallel task maintains its own apps/server/document session.

Both connectors return image blocks directly. Zelos saves those exact bytes in application runtime storage and returns paths and SHA-256 values. Use the returned paths for follow-up inspection instead of assuming a project `output/mcp/` directory or rerunning a successful render. Copy required evidence into the final delivery package. Keep an evidence ledger containing original relative path/hash, physical page or CAD target, crop coordinates, image path/hash, unresolved items and review warnings. Final terminal JSON/Excel must still pass the skill's schemas and validation scripts.
