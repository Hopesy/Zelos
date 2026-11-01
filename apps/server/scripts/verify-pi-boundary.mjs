import { readdir, readFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';
import { piInternalContracts, piMemberContracts } from '../src/pi/contracts.mjs';

const adapterFiles = new Set(['pi/contracts.mjs', 'pi/compatibility.mjs', 'pi/session-compat.ts']);
const privateMembers = new Set(Object.values(piMemberContracts).flatMap(Object.keys));
const internalPaths = new Set(Object.values(piInternalContracts).map(contract => contract.path));
const publicSubpaths = new Set([
  '@earendil-works/pi-ai/utils/estimate', '@earendil-works/pi-codemode/source', '@earendil-works/pi-mcp/oauth',
]);
const piPackage = /^@earendil-works\/pi-[\w-]+$/;
const piReference = /@earendil-works[\\/]pi-[\w-]+/;
const literal = node => node?.type === 'StringLiteral' ? node.value : undefined;
const expressionName = node => node?.type === 'Identifier' ? node.name
  : node?.type === 'MemberExpression' || node?.type === 'OptionalMemberExpression'
    ? `${expressionName(node.object)}.${node.computed ? literal(node.property) : node.property.name}` : '';

/** A source architecture check, independent of formatting and comments. */
export function piBoundaryViolations(code, filename) {
  if (adapterFiles.has(filename.replaceAll('\\', '/'))) return [];
  const source = parse(code, { sourceType: 'module', plugins: ['typescript', 'decorators-legacy'], createImportExpressions: true });
  const violations = [];
  const report = (node, message) => {
    const { line, column } = node.loc.start;
    violations.push(`${filename}:${line}:${column + 1} ${message}`);
  };
  const moduleSpecifier = (node, value) => {
    if (value && piReference.test(value) && !piPackage.test(value) && !publicSubpaths.has(value)) {
      report(node, 'Pi 私有路径请通过 pi/compatibility.mjs 接入；新增公开子路径需加入构建检查。');
    }
  };
  function visit(node, parent) {
    if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(node.type)) moduleSpecifier(node, literal(node.source));
    if (node.type === 'CallExpression' || node.type === 'OptionalCallExpression') {
      const name = expressionName(node.callee);
      const value = literal(node.arguments[0]);
      if (name === 'import' || name === 'require') moduleSpecifier(node, value);
      if ((name.endsWith('.resolve') || name === 'findPackageJSON') && value && piReference.test(value)) {
        report(node, 'Pi 安装目录解析统一放在兼容层。');
      }
      if (name === 'loadPiInternal' && (!value || !Object.hasOwn(piInternalContracts, value))) {
        report(node, 'Pi 内部适配器必须使用合同清单中的固定标识。');
      }
    }
    if (node.type === 'StringLiteral') {
      if (internalPaths.has(node.value) || /(?:^|\/)node_modules\/@earendil-works\/pi-/.test(node.value.replaceAll('\\', '/'))) {
        report(node, 'Pi 私有文件路径统一放在兼容层。');
      }
    }
    const member = ['MemberExpression', 'OptionalMemberExpression'].includes(node.type) ? (node.computed ? literal(node.property) : node.property.name)
      : node.type === 'ObjectProperty' && parent?.type === 'ObjectPattern' ? (literal(node.key) ?? node.key.name) : undefined;
    // _meta is a public MCP protocol field.
    if (member && member !== '_meta' && (privateMembers.has(member) || /^_[a-zA-Z]/.test(member))) report(node, '内部成员访问请收敛到经过合同检查的适配层。');
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) { for (const child of value) if (child?.type) visit(child, node); }
      else if (value?.type) visit(value, node);
    }
  }
  visit(source);
  return violations;
}

export async function verifyPiBoundary(service) {
  const root = resolve(service, 'src'), violations = [];
  let files = 0;
  async function visit(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile() && /\.(?:ts|mjs)$/.test(entry.name)) {
        files++;
        violations.push(...piBoundaryViolations(await readFile(path, 'utf8'), relative(root, path)));
      }
    }
  }
  await visit(root);
  if (violations.length) throw Error(`Pi 接入架构检查失败：\n${violations.join('\n')}`);
  return { files, adapters: adapterFiles.size };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await verifyPiBoundary(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
  console.log(`Pi 接入架构检查通过：${result.files} 个源码文件，${result.adapters} 个兼容层文件。`);
}
