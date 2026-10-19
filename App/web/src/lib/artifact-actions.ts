import { downloadUrl } from "./api";
import type { StoredFile } from "../stores/zelos";
export async function fileAction(
  file: StoredFile,
  action: "reveal" | "open" | "save",
) {
  if (window.zelosDesktop?.fileAction)
    return window.zelosDesktop.fileAction(file.id, action);
  const link = document.createElement("a");
  link.href = downloadUrl(file.id);
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  return { ok: true };
}
export function artifactIcon(name: string) {
  if (/\.(png|jpe?g|gif|webp|svg)$/i.test(name)) return "Image";
  if (/\.(xlsx?|csv|tsv)$/i.test(name)) return "Table";
  if (/\.(pptx?)$/i.test(name)) return "Presentation";
  if (/\.(mp4|webm)$/i.test(name)) return "Video";
  if (/\.(html?|vue|tsx?|jsx?|cs|xaml|py|json|css|go|rs|sh|sql)$/i.test(name))
    return "Code2";
  return "FileText";
}
