from __future__ import annotations

import argparse
import hashlib
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable, Optional

from PIL import Image, ImageOps

from terminal_common import ContractError, relative_posix, write_json
from repdf_client import PDFDocument, RePDFClient, pdf_backend


IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".webp"}
IMAGE_MEDIA_TYPES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".tif": "image/tiff",
    ".tiff": "image/tiff",
    ".bmp": "image/bmp",
    ".webp": "image/webp",
}


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def page_orientation(width: int, height: int) -> str:
    if width == height:
        return "square"
    return "landscape" if width > height else "portrait"


def find_poppler_path(explicit: Optional[str]) -> Optional[str]:
    candidates: list[Path] = []
    if explicit:
        candidates.append(Path(explicit))
    configured = os.getenv("POPPLER_PATH")
    if configured:
        candidates.append(Path(configured))

    executable_names = ("pdfinfo.exe", "pdftoppm.exe") if os.name == "nt" else ("pdfinfo", "pdftoppm")
    for candidate in candidates:
        resolved = candidate.expanduser().resolve()
        if all((resolved / name).is_file() for name in executable_names):
            return str(resolved)
    return None


def render_pdf(source: Path, dpi: int, poppler_path: Optional[str]) -> Iterable[Image.Image]:
    try:
        from pdf2image import convert_from_path, pdfinfo_from_path
    except ImportError as exc:
        raise ContractError("legacy PDF 后端需要 uv sync --locked --extra legacy-pdf 和外部 Poppler") from exc

    try:
        info = pdfinfo_from_path(str(source), poppler_path=poppler_path)
        page_count = int(info["Pages"])
    except Exception as exc:
        raise ContractError(
            "无法读取 PDF。请确认 Poppler 的 pdfinfo/pdftoppm 可用，或设置 POPPLER_PATH"
        ) from exc

    for page_number in range(1, page_count + 1):
        try:
            pages = convert_from_path(
                str(source),
                dpi=dpi,
                first_page=page_number,
                last_page=page_number,
                fmt="png",
                thread_count=1,
                poppler_path=poppler_path,
            )
        except Exception as exc:
            raise ContractError(f"PDF 第 {page_number} 页渲染失败: {exc}") from exc
        if len(pages) != 1:
            raise ContractError(f"PDF 第 {page_number} 页渲染结果数量异常: {len(pages)}")
        yield pages[0].convert("RGB")


def render_image(source: Path) -> Iterable[Image.Image]:
    try:
        with Image.open(source) as image:
            normalized = ImageOps.exif_transpose(image).convert("RGB")
            yield normalized.copy()
    except Exception as exc:
        raise ContractError(f"无法读取图片: {source}") from exc


def create_overview(page: Image.Image, max_side: int) -> Image.Image:
    overview = page.copy()
    overview.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
    return overview


def prepare_pages(
    source: Path,
    output_dir: Path,
    dpi: int = 300,
    overview_max_side: int = 1600,
    poppler_path: Optional[str] = None,
    backend: Optional[str] = None,
    repdf_url: Optional[str] = None,
) -> Path:
    source = source.expanduser().resolve()
    output_dir = output_dir.expanduser().resolve()
    if not source.is_file():
        raise ContractError(f"输入文件不存在: {source}")
    if output_dir.exists() and any(output_dir.iterdir()):
        raise ContractError(f"输出目录必须不存在或为空，避免覆盖旧结果: {output_dir}")
    if dpi < 72 or dpi > 1200:
        raise ContractError(f"DPI 超出允许范围 72-1200: {dpi}")
    if overview_max_side < 512:
        raise ContractError("overview-max-side 不能小于 512")

    suffix = source.suffix.lower()
    document = None
    selected_backend = pdf_backend(backend or ('repdf' if repdf_url else None))
    if suffix == ".pdf":
        media_type = "application/pdf"
        if selected_backend == 'repdf':
            resolved_poppler = None
            document = PDFDocument(source, cache=output_dir/'raw'/'services', client=RePDFClient(repdf_url))
            def service_images():
                for number in range(1,document.page_count+1):
                    _,folder = document.render(number,dpi=dpi)
                    with Image.open(folder/f'page-{number:03d}.png') as image:
                        yield image.convert('RGB')
            pages = service_images()
        else:
            resolved_poppler = find_poppler_path(poppler_path)
            pages = render_pdf(source, dpi, resolved_poppler)
    elif suffix in IMAGE_SUFFIXES:
        media_type = IMAGE_MEDIA_TYPES[suffix]
        resolved_poppler = None
        pages = render_image(source)
    else:
        raise ContractError(f"不支持的输入格式: {suffix or '<无扩展名>'}")

    return write_prepared_pages(source, output_dir, pages, dpi, overview_max_side,
        media_type=media_type, render={
            "dpi": dpi, "overview_max_side": overview_max_side,
            "poppler_path_used": bool(resolved_poppler),
            "backend": selected_backend if suffix == '.pdf' else 'image',
            **({'service_capabilities': document.capabilities} if document else {}),
        })


def write_prepared_pages(source, output_dir, pages, dpi, overview_max_side, *, media_type, render):
    """Shared image/manifest writer for HTTP processing and verified MCP exports."""
    raw_pages_dir = output_dir / "raw" / "pages"
    overview_dir = output_dir / "raw" / "overview"
    for directory in (raw_pages_dir, overview_dir, output_dir / "raw" / "model-responses", output_dir / "evidence"):
        directory.mkdir(parents=True, exist_ok=True)
    page_records = []
    for index, page in enumerate(pages, start=1):
        page_path = raw_pages_dir / f"page-{index:03d}.png"
        overview_path = overview_dir / f"page-{index:03d}-overview.png"
        page.save(page_path, format="PNG", optimize=True)
        overview = create_overview(page, overview_max_side)
        overview.save(overview_path, format="PNG", optimize=True)
        width, height = page.size
        page.close()
        overview.close()
        page_records.append(
            {
                "page": index,
                "width_px": width,
                "height_px": height,
                "dpi": dpi,
                "page_orientation": page_orientation(width, height),
                "page_image": relative_posix(page_path, output_dir),
                "overview_image": relative_posix(overview_path, output_dir),
            }
        )
    if not page_records:
        raise ContractError("输入文件没有可渲染页面")

    manifest_path = output_dir / "manifest.json"
    manifest = {
        "schema_version": "1.0.0",
        "status": "prepared",
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "source": {
            "name": source.name,
            "sha256": sha256_file(source),
            "media_type": media_type,
            "size_bytes": source.stat().st_size,
        },
        "render": render,
        "page_count": len(page_records),
        "pages": page_records,
    }
    write_json(manifest_path, manifest)
    return manifest_path


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="将端子排 PDF/图片标准化为高清页、总览图和 manifest.json"
    )
    parser.add_argument("source", type=Path, help="PDF 或图片路径")
    parser.add_argument("--output-dir", type=Path, required=True, help="本次任务的独立输出目录")
    parser.add_argument("--dpi", type=int, default=300, help="PDF 渲染 DPI，默认 300")
    parser.add_argument(
        "--overview-max-side", type=int, default=1600, help="总览图最长边，默认 1600"
    )
    parser.add_argument("--poppler-path", help="可选的 Poppler bin 目录")
    parser.add_argument("--pdf-backend", choices=('legacy','repdf'), help="PDF 处理后端")
    parser.add_argument("--repdf-url", help="RePDF HTTP 服务地址")
    return parser


def main() -> int:
    args = build_parser().parse_args()
    try:
        manifest = prepare_pages(
            args.source,
            args.output_dir,
            dpi=args.dpi,
            overview_max_side=args.overview_max_side,
            poppler_path=args.poppler_path,
            backend=args.pdf_backend,
            repdf_url=args.repdf_url,
        )
    except ContractError as exc:
        raise SystemExit(str(exc)) from exc
    print(manifest)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
