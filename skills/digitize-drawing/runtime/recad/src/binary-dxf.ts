import { CadError } from './contracts.ts'

export const binaryDxfSentinel = Buffer.from('AutoCAD Binary DXF\r\n\x1a\0', 'ascii')

/** Decode the tag envelope, not CAD geometry. Keep string/codepage bytes intact.
 * https://help.autodesk.com/cloudhelp/2019/ENU/AutoCAD-DXF/files/GUID-FC1C3C69-DBC2-49E4-893A-000D6538C0FE.htm
 * The original binary file remains the hash-bound input; this is an in-memory
 * adapter for the same DXF record validation and independent database reader. */
export function binaryDxfToText(input: Buffer): Buffer {
  if (!input.subarray(0, 22).equals(binaryDxfSentinel))
    throw new CadError('INVALID_BINARY_DXF', '二进制 DXF 文件头无效')
  let cursor = 22
  const pieces: string[] = []
  let outputBytes = 0
  const fail = (message: string): never => {
    throw new CadError('INVALID_BINARY_DXF', message, { byteOffset: cursor })
  }
  const need = (n: number) => {
    if (cursor + n > input.length) fail('二进制 DXF 数据截断')
  }
  need(2)
  // SECTION's leading group 0 distinguishes pre-R14 one-byte envelopes from
  // modern little-endian 16-bit codes. Legacy extended codes use FF + uint16.
  const legacy = input[cursor] === 0 && input[cursor + 1] !== 0
  const between = (code: number, lo: number, hi: number) => code >= lo && code <= hi
  while (cursor < input.length) {
    need(legacy ? 1 : 2)
    let code = legacy ? input[cursor++]! : input.readUInt16LE(cursor)
    if (!legacy) cursor += 2
    else if (code === 255) {
      need(2)
      code = input.readUInt16LE(cursor)
      cursor += 2
      if (code < 255) fail('旧版二进制 DXF 扩展组码无效')
    }
    let value: string
    if (between(code, 310, 319) || code === 1004) {
      need(1)
      const size = input[cursor++]!
      if (size > 127) fail('二进制 DXF 数据块超过 127 字节')
      need(size)
      value = input
        .subarray(cursor, cursor + size)
        .toString('hex')
        .toUpperCase()
      cursor += size
    } else if (between(code, 290, 299)) {
      need(1)
      const bool = input[cursor++]!
      if (bool > 1) fail('二进制 DXF 布尔值必须为 0 或 1')
      value = String(bool)
    } else if (
      between(code, 60, 79) ||
      between(code, 170, 179) ||
      between(code, 270, 289) ||
      between(code, 370, 389) ||
      between(code, 400, 409) ||
      between(code, 1060, 1070)
    ) {
      need(2)
      value = String(input.readInt16LE(cursor))
      cursor += 2
    } else if (
      between(code, 90, 99) ||
      between(code, 420, 429) ||
      between(code, 440, 459) ||
      code === 1071
    ) {
      need(4)
      value = String(input.readInt32LE(cursor))
      cursor += 4
    } else if (between(code, 160, 169)) {
      need(8)
      const integer = input.readBigInt64LE(cursor)
      cursor += 8
      if (integer > BigInt(Number.MAX_SAFE_INTEGER) || integer < BigInt(Number.MIN_SAFE_INTEGER))
        fail('二进制 DXF 整数超出数据库精确表示范围')
      value = String(integer)
    } else if (
      between(code, 10, 59) ||
      between(code, 110, 149) ||
      between(code, 210, 239) ||
      between(code, 460, 469) ||
      between(code, 1010, 1059)
    ) {
      need(8)
      const number = input.readDoubleLE(cursor)
      cursor += 8
      if (!Number.isFinite(number)) fail('二进制 DXF 包含非有限数')
      value = String(number)
    } else if (
      between(code, 0, 9) ||
      between(code, 100, 102) ||
      code === 105 ||
      between(code, 300, 309) ||
      between(code, 320, 369) ||
      between(code, 390, 399) ||
      between(code, 410, 419) ||
      between(code, 430, 439) ||
      between(code, 470, 481) ||
      between(code, 1000, 1003) ||
      between(code, 1005, 1009)
    ) {
      const end = input.indexOf(0, cursor)
      if (end < 0) fail('二进制 DXF 字符串未终止')
      value = input.subarray(cursor, end).toString('latin1')
      cursor = end + 1
      if (/[\r\n]/.test(value)) fail('二进制 DXF 字符串包含未转义换行')
    } else fail('未知二进制 DXF 组码：' + code)
    const pair = `${code}\n${value!}\n`
    outputBytes += pair.length
    if (outputBytes > 240 * 1024 * 1024) fail('二进制 DXF 展开后超过 240 MiB')
    pieces.push(pair)
    if (code === 0 && value! === 'EOF' && cursor !== input.length)
      fail('二进制 DXF EOF 后还有额外数据')
  }
  if (pieces.at(-1) !== '0\nEOF\n') fail('二进制 DXF 缺少 EOF')
  return Buffer.from(pieces.join(''), 'latin1')
}
