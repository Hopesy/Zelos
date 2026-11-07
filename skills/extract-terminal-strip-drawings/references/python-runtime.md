# Python execution

The same business scripts serve desktop original-file tasks and caller-provided A2A tasks.

On a Windows x64 Zelos desktop, call `run_skill` once with:

```json
{"skill":"extract-terminal-strip-drawings","command":"prepare","args":{}}
```

The host downloads and verifies the fixed Python interpreter and business wheels through its capability cache. Progress appears during preparation. The result includes `ready`, installed versions, and an absolute `runtime` configuration path. Repeated calls verify and reuse the same cached versions. A cancelled or failed download can be retried. Offline use requires those same capability archives to have been downloaded or imported beforehand.

Use the returned path with the existing script launcher:

```text
node <skill>/scripts/run.mjs --runtime <returned-runtime-path> crop_terminal_regions.py [arguments]
```

This entry also runs `import_mcp_pages.py`, `merge_and_validate.py`, `project_delivery.py`, and the other scripts described in the workflow. Keep the Skill resources unchanged. All outputs belong in the authorized task workspace. The prepared environment contains Pillow, jsonschema, openpyxl and their locked dependencies; rendering and document parsing use the configured RePDF/ReCAD services.

When the caller provides Python, use its explicit entry directly:

```text
node <skill>/scripts/run.mjs --python <caller-python> <script.py> [arguments]
```

`XDTERMINAL_PYTHON` remains the default interpreter override. The caller owns its interpreter, dependency installation and service endpoints. The desktop-managed archive set currently targets Windows x64; other platforms use the caller entry. Runtime preparation is an environment operation; business validation and final delivery still use the canonical scripts and result schema.
