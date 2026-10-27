import { createHash } from 'node:crypto'
import { CadError } from './contracts.ts'

/** These graphs describe the saved entities. We retain and check the graph;
 * changing parameters or solving constraints is outside the printing API. */
export function captureConstraintGroups(module: any, pointer: number, sourceSha256: string) {
  const groups: any[] = module.xdtrace_constraint_groups(pointer)
  const fail = (handle: string, reason: string): never => {
    throw new CadError('DWG_CONSTRAINT', '二维约束组未通过完整性核验：' + reason, { handle })
  }
  return groups.map((group) => {
    const handle = group.handle
    if (group.version !== 2 || group.geometryStatus !== 0)
      fail(handle, '版本尚未验证或约束需要重新计算')
    if (!group.owner || group.owner !== group.owningNetwork || group.actionBody !== '0')
      fail(handle, '约束组归属或动作体不受支持')
    if (!Array.isArray(group.nodes) || group.nodes.length > 100000) fail(handle, '节点数量无效')
    const nodes = new Map<number, any>(group.nodes.map((node: any) => [node.id, node]))
    if (nodes.size !== group.nodes.length) fail(handle, '节点编号重复')
    const actions = new Set(group.actions.map((action: any) => action.handle))
    if (
      actions.size !== group.actions.length ||
      group.actions.some((a: any) => a.handle === '0' || a.type !== 'ASSOCGEOMDEPENDENCY')
    )
      fail(handle, '几何依赖缺失或类型无效')
    for (const node of group.nodes) {
      if (!Number.isInteger(node.id) || node.id <= 0 || node.id >= group.maxNodeId)
        fail(handle, '节点编号超出范围')
      if (
        new Set(node.connections).size !== node.connections.length ||
        node.connections.some((id: number) => !nodes.get(id)?.connections.includes(node.id))
      )
        fail(handle, '连接缺失、重复或不对称')
      if (node.type === 'AcConstrainedImplicitPoint') {
        if (
          node.dependency !== '0' ||
          node.geometryNodeId !== 0 ||
          node.pointIndex !== -1 ||
          ![0, 1, 2].includes(node.pointType) ||
          nodes.get(node.curveId)?.type !== 'AcConstrainedBoundedLine'
        )
          fail(handle, '隐式点引用或类型不受支持')
      } else if (node.type === 'AcConstrainedBoundedLine') {
        if (!actions.has(node.dependency) || node.geometryNodeId !== 0 || node.ray)
          fail(handle, '线段依赖或类型不受支持')
        for (const value of [node.point, node.direction, node.start, node.end])
          if (!Array.isArray(value) || value.length !== 3 || !value.every(Number.isFinite))
            fail(handle, '线段坐标无效')
      } else if (
        ![
          'AcPointCurveConstraint',
          'AcPointCoincidenceConstraint',
          'AcMidPointConstraint',
        ].includes(node.type) ||
        node.ownerId !== 0
      )
        fail(handle, '节点类型或复合约束不受支持')
    }
    if (
      !Number.isInteger(group.rawBitCount) ||
      group.rawBitCount <= 0 ||
      !/^[a-f0-9]+$/.test(group.rawHex) ||
      group.rawHex.length !== Math.ceil(group.rawBitCount / 8) * 2
    )
      fail(handle, '原始约束数据未完整保留')
    return {
      ...group,
      sourceSha256,
      evaluation: 'saved-geometry' as const,
      solverExecuted: false as const,
      rawSha256: createHash('sha256').update(Buffer.from(group.rawHex, 'hex')).digest('hex'),
    }
  })
}
