import { Inject, Injectable, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { Database } from './database.js';
import { DocumentsService } from './documents.js';

/** Bounded background extraction inside the same application process. */
@Injectable()
export class DocumentIndexService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private pending?: Promise<void>;
  private closing = false;
  constructor(@Inject(Database) private db: Database, @Inject(DocumentsService) private documents: DocumentsService) {}
  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick().catch(() => {}), 1500);
    this.timer.unref();
  }
  tick() {
    if (this.closing) return Promise.resolve();
    return this.pending ||= this.batch().finally(() => { this.pending = undefined; });
  }
  private async batch() {
    const files = await this.db.rows("SELECT id,path,name,search_revision FROM files WHERE search_status='pending' AND device_id IS NULL ORDER BY created LIMIT 3");
    for (const file of files) {
      if (this.closing) return;
      let content = '', status = 'ready', error: string | null = null;
      try {
        const doc = await this.documents.read(file.path, file.name);
        content = doc.content.slice(0, 250000).replaceAll('\0', '');
        if (doc.truncated || doc.content.length > 250000) status = 'partial';
        if (doc.warnings.length) error = doc.warnings.join('；').slice(0, 400);
        if (!content.trim()) { status = 'empty'; error ||= '未提取到文字，扫描文档请先执行 OCR。'; }
      } catch (e) {
        const message = (e as Error).message;
        if (message.includes('正在处理中')) continue;
        status = message.includes('不支持') ? 'unsupported' : 'failed';
        error = status === 'unsupported' ? '此格式暂不支持正文检索' : '正文提取失败，可重新索引或转换文件格式';
      }
      await this.db.query('UPDATE files SET search_text=$3,search_status=$4,search_error=$5 WHERE id=$1 AND search_revision=$2', [file.id, file.search_revision, content, status, error]);
    }
  }
  async onModuleDestroy() { this.closing = true; clearInterval(this.timer); await this.pending; }
}
