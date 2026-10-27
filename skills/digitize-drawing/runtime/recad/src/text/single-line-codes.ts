/** TEXT percent codes are a stream, not MTEXT markup. Decode exactly once:
 * e.g. %%%u is the literal characters %u, not an underline toggle. */
export type SingleLineToken = { text: string } | { toggle: 'u' | 'o' | 'k' }

export function singleLineCodes(raw: string): SingleLineToken[] {
  const tokens: SingleLineToken[] = []
  let offset = 0
  for (const match of raw.matchAll(/%%([dpc%uok]|\d{3})/gi)) {
    if (match.index! > offset) tokens.push({ text: raw.slice(offset, match.index) })
    const code = match[1]!.toLowerCase()
    if (code === 'u' || code === 'o' || code === 'k') tokens.push({ toggle: code })
    else
      tokens.push({
        text:
          ({ d: '°', p: '±', c: 'Ø', '%': '%' } as Record<string, string>)[code] ??
          String.fromCharCode(Number(code)),
      })
    offset = match.index! + match[0].length
  }
  if (offset < raw.length) tokens.push({ text: raw.slice(offset) })
  return tokens
}
