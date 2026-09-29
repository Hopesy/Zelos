import hljs from 'highlight.js/lib/common';
import powershell from 'highlight.js/lib/languages/powershell';
import csharp from 'highlight.js/lib/languages/csharp';

hljs.registerLanguage('powershell', powershell);
hljs.registerLanguage('csharp', csharp);
const aliases: Record<string, string> = { vue: 'xml', html: 'xml', svg: 'xml', jsx: 'javascript', tsx: 'typescript', shell: 'bash', sh: 'bash', zsh: 'bash', ps1: 'powershell', pwsh: 'powershell', 'c#': 'csharp' };
const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function highlightCode(source: string, hint: string) {
  const language = aliases[hint.toLowerCase()] || hint.toLowerCase();
  // Retain the complete text even when highlighting a very large block is costly.
  if (source.length > 160000) return escape(source);
  try {
    if (hljs.getLanguage(language)) return hljs.highlight(source, { language, ignoreIllegals: true }).value;
    if (!language && source.length < 12000) return hljs.highlightAuto(source, ['javascript', 'python', 'json', 'bash', 'sql', 'xml']).value;
  } catch { /* An incomplete streaming fence can always fall back to plain text. */ }
  return escape(source);
}
