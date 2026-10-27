import { StringDecoder } from 'node:string_decoder';
import { modelTextRedactor } from './model-headers.js';

/** Streaming redaction must carry both literal secrets and credential syntax
 * across chunks. It never buffers a whole line or a whole credential value. */
export function logRedactor(secrets: string[]) {
  const literal = modelTextRedactor(secrets.filter(Boolean)), decoder = new StringDecoder('utf8');
  let pending = '', mode: 'plain' | 'key' | 'bearer' | 'leading' | 'value' = 'plain';
  let quote = '', keyQuote = false, escaped = false, headerValue = false;
  function redact(text: string, final: boolean) {
    pending += literal.push(text, final); let output = '';
    while (pending.length) {
      if (mode === 'plain') {
        const match = /Bearer|api[_-]?key|password|authorization|secret|access[_-]?token/i.exec(pending);
        if (match) {
          output += pending.slice(0, match.index + match[0].length);
          pending = pending.slice(match.index + match[0].length);
          mode = match[0].toLowerCase() === 'bearer' ? 'bearer' : 'key'; keyQuote = false;
          headerValue = match[0].toLowerCase() === 'authorization';
          continue;
        }
        let count = final ? pending.length : Math.max(0, pending.length - 24);
        if (count < pending.length && /[\uD800-\uDBFF]/.test(pending[count - 1] || '')) count--;
        output += pending.slice(0, count); pending = pending.slice(count); break;
      }
      const char = pending[0]!;
      if (mode === 'key') {
        if (/\s/.test(char) || (!keyQuote && /["']/.test(char))) { output += char; if (/["']/.test(char)) keyQuote = true; }
        else if (/[=:]/.test(char)) { output += char; mode = 'leading'; quote = ''; }
        else { mode = 'plain'; continue; }
      } else if (mode === 'bearer') {
        if (/\s/.test(char)) { output += char; mode = 'leading'; quote = ''; }
        else { mode = 'plain'; continue; }
      } else if (mode === 'leading') {
        if (!quote && /\s/.test(char)) output += char;
        else if (!quote && /["']/.test(char)) { quote = char; output += char; }
        else if ((quote && char === quote) || (!quote && /[,}]/.test(char))) { output += char; mode = 'plain'; }
        else { output += '[REDACTED]'; mode = 'value'; escaped = char === '\\'; }
      } else {
        if (quote ? char === quote && !escaped : (headerValue ? /[\r\n,"'}]/ : /[\s,"'}]/).test(char)) { output += char; mode = 'plain'; }
        escaped = char === '\\' && !escaped;
      }
      pending = pending.slice(1);
    }
    return output.replace(/\0/g, '\\u0000');
  }
  return {
    push: (bytes: Buffer) => redact(decoder.write(bytes), false),
    finish: () => redact(decoder.end(), true),
  };
}
