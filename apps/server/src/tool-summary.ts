const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Capture metadata from the bytes already read by Pi, never reread a pathname
 * or infer a line range from file text that happens to look like a Pi notice. */
export function readResultMetadata(bytes: Buffer, image: boolean, args: { offset?: number; limit?: number }) {
  if (image) return { image: true, bytes: bytes.length };
  let totalLines = 1;
  for (let at = bytes.indexOf(10); at !== -1; at = bytes.indexOf(10, at + 1)) totalLines++;
  const start = args.offset || 1;
  return { bytes: bytes.length, start, selectedLines: Math.min(args.limit ?? totalLines, totalLines - start + 1), totalLines };
}

/** Only host/native numeric metadata is interpreted as counts or exit codes.
 * Search text without structured counts is described as output lines, including
 * context, not as matching files or hits. Arbitrary MCP text is never parsed. */
export function toolResultSummary(name: string, raw: unknown, isError = false): string | undefined {
  const result = object(raw), details = object(result.details), truncation = object(details.truncation);
  const structured = object(result.structuredContent), content = Array.isArray(result.content) ? result.content.map(object) : [];
  const texts = content.filter(part => part.type === 'text' && typeof part.text === 'string').map(part => part.text as string);
  const truncated = truncation.truncated === true;
  const suffix = truncated ? ' · 输出已截取' : '';
  if(name==='delegate_tasks'||name==='spawn_agents'){
    const subtasks=object(details.subtasks);
    if(name==='spawn_agents'&&count(subtasks.total))return `已派发 ${subtasks.total} 个子任务`;
    if(count(subtasks.total)&&count(subtasks.completed))return `${subtasks.completed}/${subtasks.total} 个子任务完成`;
  }
  if (name === 'bash' || name === 'powershell') {
    const code = structured.exit_code;
    if (typeof code === 'number' && Number.isSafeInteger(code)) return `退出码 ${code}${suffix}`;
    // An error/abort without a native exit code must not appear successful.
    return undefined;
  }
  if (['workspace_exec', 'run_code', 'install_dependencies', 'import_repository'].includes(name) && texts.length === 1) {
    try {
      const parsed = object(JSON.parse(texts[0]!)), value = object(parsed.result ?? parsed), code = value.exitCode;
      if (typeof code === 'number' && Number.isSafeInteger(code)) return `退出码 ${code}`;
    } catch { /* Old or unsuccessful calls may only contain an error string. */ }
  }
  if (isError || result.isError === true) return undefined;
  if (name === 'read') {
    const meta = object(details.zelosRead);
    if (meta.image === true) return content.some(part => part.type === 'image') ? '已读取图片' : '未返回图片内容';
    if (meta.bytes === 0) return '空文件';
    const lines = truncated ? truncation.outputLines : meta.selectedLines;
    if (truncation.firstLineExceedsLimit === true) return '单行过长 · 未返回文本';
    if (count(meta.start) && meta.start > 0 && count(lines) && lines > 0 && count(meta.totalLines)) {
      const end = meta.start + lines - 1;
      if (end <= meta.totalLines) return `${meta.start === end ? `第 ${end} 行` : `第 ${meta.start}–${end} 行`}${end < meta.totalLines ? ' · 尚有后续' : ''}${suffix}`;
    }
    return truncated ? '输出已截取' : undefined;
  }
  if (name === 'write' || name === 'write_file') {
    const bytes = details.zelosWriteBytes;
    if (count(bytes)) return `已写入 ${bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`}`;
  }
  if (name === 'edit' && count(details.firstChangedLine) && details.firstChangedLine > 0) return `第 ${details.firstChangedLine} 行起修改`;
  if (name === 'ls' && count(details.zelosEntries)) return `列出 ${details.zelosEntries} 项${count(details.entryLimitReached) ? ' · 尚有后续' : ''}${suffix}`;
  if (['grep', 'find', 'ls'].includes(name)) {
    const limit = details[name === 'grep' ? 'matchLimitReached' : name === 'find' ? 'resultLimitReached' : 'entryLimitReached'];
    if (count(limit) && limit > 0) return `${name === 'grep' ? '命中至少' : '结果至少'} ${limit} ${name === 'grep' ? '行' : '项'} · 已达返回上限${suffix}`;
    if (name === 'grep' && texts.length === 1 && texts[0] === 'No matches found') return '未找到匹配';
    // find does not distinguish this message from a legal file name. Leave its
    // native output accessible rather than claim either zero or one match.
    if (name === 'find' && texts.length === 1 && texts[0] === 'No files found matching pattern') return undefined;
    // These native tools append one notice only when details reports it. The
    // file names themselves may contain line breaks, so say lines, never files.
    const noticeAt = texts.length === 1 && details.linesTruncated === true ? texts[0]!.lastIndexOf('\n\n[') : -1;
    const text = truncated && typeof truncation.content === 'string' ? truncation.content
      : noticeAt >= 0 ? texts[0]!.slice(0, noticeAt) : texts.join('\n');
    const lines = text ? text.split('\n').length - Number(text.endsWith('\n')) : 0;
    return `${lines} 行结果${suffix}${details.linesTruncated === true ? ' · 长行已截取' : ''}`;
  }
  const images = content.filter(part => part.type === 'image').length;
  const parts = [images ? `${images} 张图片` : '', result.structuredContent !== undefined ? '含结构数据' : '', truncated ? '输出已截取' : ''].filter(Boolean);
  return parts.length ? parts.join(' · ') : undefined;
}
