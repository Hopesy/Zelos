import { readFile } from 'node:fs/promises';
import yauzl from 'yauzl';
import { XMLParser } from 'fast-xml-parser';

// Validate bounded archives before opening them in a native document engine.
export async function inspectOffice(path, extension) {
  const expected = { docx: 'word/document.xml', xlsx: 'xl/workbook.xml', pptx: 'ppt/presentation.xml', odt: 'content.xml', ods: 'content.xml', odp: 'content.xml' }[extension];
  if (!expected) throw Error('支持 DOCX、XLSX、PPTX、ODT、ODS、ODP；请先将旧格式另存为这些格式');
  const zip = await yauzl.fromBufferPromise(await readFile(path));
  const names = new Set(), linked = []; let size = 0, found = false;
  try {
    for await (const entry of zip.eachEntry()) {
      if (names.size >= 2000 || names.has(entry.fileName) || entry.isEncrypted()) throw Error('文档包含重复、加密或过多压缩条目');
      names.add(entry.fileName); size += entry.uncompressedSize;
      if (size > 40 * 1024 * 1024) throw Error('文档解压内容超过 40 MiB');
      if (!entry.fileName.endsWith('/') && /vbaproject|(^|\/)(embeddings|scripts|basic)\//i.test(entry.fileName)) throw Error('本机自动转换不接受包含宏或嵌入程序的文档');
      if (entry.fileName === expected) found = true;
      if (entry.fileName.endsWith('/')) continue;
      const stream = await zip.openReadStreamPromise(entry), chunks = [];
      const xml = /\.(xml|rels)$/i.test(entry.fileName);
      for await (const chunk of stream) if (xml) chunks.push(chunk);
      if (!xml) continue;
      const text = Buffer.concat(chunks).toString('utf8');
      if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw Error('文档 XML 包含不支持的外部声明');
      if (entry.fileName.endsWith('.rels')) {
        const rels = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true }).parse(text).Relationships?.Relationship || [];
        for (const rel of Array.isArray(rels) ? rels : [rels]) if (rel['@_TargetMode'] === 'External' && !String(rel['@_Type']).endsWith('/hyperlink')) throw Error('请先将外部链接的图片、数据或模板嵌入文档，再进行转换');
      }
      if (['odt', 'ods', 'odp'].includes(extension)) {
        const document = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, parseTagValue: false }).parse(text);
        const visit = (value, tag = '') => {
          if (!value || typeof value !== 'object') return;
          if (value['@_href'] && tag !== 'a') {
            if (linked.length >= 2000) throw Error('文档引用资源过多');
            linked.push(String(value['@_href']));
          }
          for (const [name, child] of Object.entries(value)) {
            if (Array.isArray(child)) child.forEach(item => visit(item, name)); else visit(child, name);
          }
        };
        visit(document);
      }
    }
    if (!found) throw Error('文档内容与扩展名不匹配');
    for (const href of linked) {
      if (href.startsWith('#')) continue;
      const target = decodeURIComponent(href).replace(/^\.\//, '').replace(/\/$/, '');
      if (!target || /[:\\]|(^|\/)\.\.(\/|$)/.test(target) || target.startsWith('/') || (!names.has(target) && ![...names].some(name => name.startsWith(target + '/')))) throw Error('请先将外部链接资源嵌入文档，再进行转换');
    }
  } finally { zip.close(); }
}
