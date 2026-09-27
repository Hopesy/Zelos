export interface DocumentContent {
  content: string;
  format: string;
  sections: { label: string; start: number; end: number }[];
  warnings: string[];
  truncated: boolean;
  totalPages?: number;
  totalSheets?: number;
  totalSlides?: number;
}
export function fileFormat(name: string) {
  return name.split(".").pop()?.toUpperCase() || "文件";
}
export function fileReadable(name: string) {
  return /\.(png|jpg|jpeg|gif|webp|mp3|wav|ogg|webm|m4a|mp4|pdf|docx|xlsx|pptx|txt|md|csv|tsv|json|html|css|js|ts|vue|xml|yaml|yml|log|svg|py|sql)$/i.test(
    name,
  );
}
export function fileSize(size: number) {
  return size < 1024
    ? `${size} B`
    : size < 1024 * 1024
      ? `${(size / 1024).toFixed(1)} KB`
      : `${(size / 1024 / 1024).toFixed(1)} MB`;
}
