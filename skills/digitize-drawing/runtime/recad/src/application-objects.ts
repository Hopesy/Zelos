import { createHash } from 'node:crypto'
import { CadError } from './contracts.ts'

/** Retain application data without executing AutoLISP. Tianzheng configuration
 * is an explicit omission; other unknown object classes still fail natively. */
export function captureApplicationObjects(module: any, pointer: number, sourceSha256: string) {
  const records: any[] = module.xdtrace_app_objects(pointer)
  return records.map((record) => {
    const fail = (reason: string): never => {
      throw new CadError('DWG_APPLICATION_OBJECT', reason, {
        handle: record.handle,
        type: record.type,
      })
    }
    if (!record.owner || record.owner === '0' || record.extension !== '0' || record.eedCount)
      fail('应用附加对象存在尚未支持的归属、扩展或 EED')
    if (
      !Number.isInteger(record.rawBitCount) ||
      record.rawBitCount <= 0 ||
      !/^[a-f0-9]+$/.test(record.rawHex) ||
      record.rawHex.length !== Math.ceil(record.rawBitCount / 8) * 2
    )
      fail('应用附加对象原始载荷不完整')
    if (record.type === 'VLO-VL') {
      if (
        record.disposition !== 'retained-data' ||
        record.signature !== -64512 ||
        record.flags !== 0 ||
        typeof record.serializedValue !== 'string' ||
        record.length !== record.serializedValue.length ||
        !/^[\x20-\x7e]*$/.test(record.serializedValue) ||
        record.reactors.some((id: string) => id !== record.owner)
      )
        fail('VLO-VL 数据版本、编码或归属未通过核验')
    } else if (record.type !== 'TCH_DBCONFIG' || record.disposition !== 'ignored-tianzheng')
      fail('未知应用对象不允许跳过')
    return {
      ...record,
      sourceSha256,
      executed: false,
      rawSha256: createHash('sha256').update(Buffer.from(record.rawHex, 'hex')).digest('hex'),
    }
  })
}

export function validateApplicationOwnership(records: any[], model: any) {
  const dicts = new Map<string, any>(
    model.objects.DICTIONARY.map((d: any) => [d.handle.toUpperCase(), d]),
  )
  for (const record of records) {
    const owner = dicts.get(record.owner)
    const names =
      owner &&
      Object.entries(owner.entries)
        .filter(([, id]) => id === record.handle)
        .map(([name]) => name)
    if (!names || names.length !== 1)
      throw new CadError('DWG_APPLICATION_OBJECT', '应用对象缺少唯一字典归属', {
        handle: record.handle,
      })
    record.dictionaryKey = names[0]
    record.attachedTo = owner.ownerHandle
  }
}
