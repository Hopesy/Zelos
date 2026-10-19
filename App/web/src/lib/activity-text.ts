import MarkdownIt from 'markdown-it';

const markdown = new MarkdownIt({ html: false });
// CommonMark leaves emphasis touching punctuation (e.g. 编辑了**/three.js**)
// as text. Clean those paired presentation markers after joining prose tokens.
function plainToken(text: string) {
  return text.replace(/(\*{1,3}|_{1,3}|~~)(?=\S)([\s\S]*?\S)\1/g, '$2');
}
type TextToken = { type: string; content: string; children?: TextToken[] | null; block?: boolean; nesting?: number };
function textOf(tokens: TextToken[], code: string[]): string {
  return tokens.map(token => {
    if (token.children) return textOf(token.children, code);
    if (token.type === 'text') return token.content;
    // Protect code from prose cleanup, including markers split around a code
    // span. MarkdownIt replaces input NULs, so these placeholders cannot collide.
    if (['code_inline', 'code_block', 'fence'].includes(token.type)) return `\u0000${code.push(token.content) - 1}\u0000`;
    if (['softbreak', 'hardbreak'].includes(token.type) || token.block && token.nesting === -1) return ' ';
    return '';
  }).join('');
}

/** Prose-only display conversion. Never apply this to commands or raw file data. */
export function plainActivityText(text: string): string {
  const code: string[] = [];
  return plainToken(textOf(markdown.parse(text, {}), code))
    .replace(/\u0000(\d+)\u0000/g, (_, index: string) => code[Number(index)]!)
    .replace(/\s+/g, ' ').trim();
}

/** Strip whole-value presentation wrappers while retaining literal path syntax. */
export function displayFilePath(path: string): string {
  let value = path.trim();
  for (let i = 0; i < 4; i++) {
    const wrapped = /^(\*{1,3}|_{1,3}|`+|~~)(\S[\s\S]*?)\1$/.exec(value);
    if (wrapped) { value = wrapped[2]!.trim(); continue; }
    const link = /^\[([^\]]+)\]\([^\n]+\)$/.exec(value);
    if (link) { value = link[1]!; continue; }
    break;
  }
  return value;
}
