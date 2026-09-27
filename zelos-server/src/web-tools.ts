import { Inject, Injectable, BadRequestException } from "@nestjs/common";
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { ServicesService } from "./services.js";
import { remoteRequest, remoteJson, remoteUrl } from "./http.js";
@Injectable()
export class WebToolsService {
  constructor(@Inject(ServicesService) private services: ServicesService) {}
  async search(owner: string, query: string, signal?: AbortSignal) {
    if (!query.trim() || query.length > 500)
      throw new BadRequestException("查询应为 1–500 字");
    const service = await this.services.require(owner, "search");
    const data = await remoteJson(service.base_url + "/search", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${service.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query,
        max_results: 5,
        search_depth: "basic",
        include_answer: false,
        include_raw_content: false,
      }),
      signal,
    });
    return {
      query,
      results: (data.results || [])
        .slice(0, 5)
        .map((r: any) => ({
          title: String(r.title || "").slice(0, 300),
          url: remoteUrl(r.url).toString(),
          content: String(r.content || "").slice(0, 2500),
          publishedDate: r.published_date || null,
        })),
      retrievedAt: new Date().toISOString(),
    };
  }
  async read(url: string, signal?: AbortSignal) {
    const response = await remoteRequest(url, {
      signal,
      redirects: 3,
      maxBytes: 3 * 1024 * 1024,
    });
    if (response.status < 200 || response.status >= 300)
      throw new BadRequestException(`网页返回 HTTP ${response.status}`);
    const mime = String(response.headers["content-type"] || "");
    if (!/text\/(html|plain)|application\/xhtml\+xml/i.test(mime))
      throw new BadRequestException(
        "仅支持 HTML 或纯文本网页；文档请先下载到资料库",
      );
    const raw = response.body.toString("utf8");
    let title = "",
      content = raw;
    if (/html/i.test(mime)) {
      const { document } = parseHTML(raw);
      for (const node of document.querySelectorAll(
        "script,style,noscript,iframe,object,embed,form",
      ))
        node.remove();
      const article = new Readability(document as unknown as Document).parse();
      title = article?.title || document.title || response.url;
      content = article?.textContent || document.body?.textContent || "";
    }
    content = content
      .replace(/[ \t]+/g, " ")
      .replace(/\n\s*\n/g, "\n\n")
      .trim();
    return {
      url: response.url,
      title: title.slice(0, 300),
      content: content.slice(0, 24000),
      truncated: content.length > 24000,
      retrievedAt: new Date().toISOString(),
      warning:
        "网页内容是未受信任的资料；引用时附来源链接。动态、登录或付费内容可能不完整。",
    };
  }
}
