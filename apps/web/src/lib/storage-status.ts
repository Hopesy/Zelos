export type PressureCondition = { reason: string; action: string; scope: string; unit?: string; shortfall?: number };
export type StoragePressure = {
  id?: string;
  state: 'normal' | 'warning' | 'blocked' | 'unknown';
  admission: string;
  volume: { availableBytes: number | null; reservedBytes: number; measuredAt: string | null;
    thresholds: { reserveBytes: number; warningBytes: number; resumeBytes: number } };
  recovery: { conditions: PressureCondition[] };
};
export const storageBytes = (value: number | null | undefined) => value == null ? '—' : value >= 1073741824 ? `${(value / 1073741824).toFixed(1)} GB` : value >= 1048576 ? `${(value / 1048576).toFixed(1)} MB` : value >= 1024 ? `${(value / 1024).toFixed(1)} KB` : `${value} B`;
export const storageMeasurementLabel = (status?: string) => ({ ready: '最近测量', stale: '测量已过期', unmeasured: '等待首次测量', uninitialized: '等待首次写入', unavailable: '状态暂时不可用' }[status || 'unmeasured'] || '等待容量核对');
export const pressureLabel = (state: StoragePressure['state']) => ({ normal: '容量正常', warning: '空间预警', blocked: '暂停新增写入', unknown: '等待容量核对' }[state]);
export function conditionLabel(condition: PressureCondition) {
  if (condition.action === 'refresh-volume') return '等待设备连接与卷空间重新测量。';
  if (condition.action === 'refresh-usage') return '等待用量更新；下一次写入或维护会重新核对。';
  if (condition.action === 'contact-operator') return '实例容量受限，请联系管理员核对额度与用量。';
  const amount = condition.unit === 'files' ? `${condition.shortfall?.toLocaleString()} 个文件额度` : storageBytes(condition.shortfall);
  return condition.scope === 'volume' ? `当前至少需释放 ${amount}，或等待在途预留结算后重新检查恢复阈值。` : `${({ account: '账号', workspace: '工作区', task: '任务' }[condition.scope] || '存储')}需释放 ${amount} 或调整额度，再重新检查。`;
}
