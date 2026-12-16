import { cp, mkdir, readFile, realpath, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import {runtimePruningReason} from './runtime-pruning-policy.mjs';

// Runtime dependencies of the shared task engine, generic executor and MCP client.
// Business parsers/renderers and MCP servers belong to the calling project.
export const cliDependencies = [
  '@agentclientprotocol/sdk',
  '@earendil-works/pi-ai', '@earendil-works/pi-coding-agent', '@earendil-works/pi-codemode', '@earendil-works/pi-mcp',
  '@electric-sql/pglite', '@nestjs/common', '@nestjs/core', '@napi-rs/canvas',
  'ajv', 'cron-parser', 'dotenv', 'fast-xml-parser', 'ignore', 'image-size', 'ipaddr.js',
  'jiti', 'jszip', 'minimatch', 'pg', 'pgsql-ast-parser', 'pi-code', 'proper-lockfile', 'reflect-metadata',
  'rxjs', 'smol-toml', 'typebox', 'undici', 'ws', 'yauzl', 'zod', 'https-proxy-agent', 'socks-proxy-agent',
];

export const excludedCliPackages = [
  'zelos-recad', 'zelos-repdf', '@tesseract.js-data/chi_sim',
  '@tesseract.js-data/eng', '@nestjs/platform-fastify', '@fastify/static',
  'pdfjs-dist', 'tesseract.js', 'tesseract.js-core', 'docx', 'exceljs', 'pptxgenjs',
  'pdfkit', 'mammoth', 'tencentcloud-sdk-nodejs-ses',
];

/** Copy the installed, lockfile-resolved closure, retaining nested version conflicts. */
export async function copyCliDependencies(source, target) {
  return copyInstalledDependencies(source, target, cliDependencies, excludedCliPackages);
}

export async function copyInstalledDependencies(source, target, dependencies, excluded = []) {
  const copied = new Map(), rootPackages = new Map(), records = [];
  const compatible = (values, value) => !values || (!values.includes('!' + value) && (!values.some(x => !x.startsWith('!')) || values.includes(value)));
  async function locate(name, from) {
    let cursor = await realpath(from);
    while (true) {
      const candidate = join(cursor, 'node_modules', name);
      if (await stat(join(candidate, 'package.json')).catch(() => false)) return realpath(candidate);
      if (dirname(cursor) === cursor) break;
      cursor = dirname(cursor);
    }
  }
  async function copy(name, from, parentTarget, optional = false) {
    const directory = await locate(name, from);
    if (!directory) { if (optional) return; throw Error(`Missing CLI dependency ${name} from ${from}`); }
    const pkg = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
    if (!compatible(pkg.os, process.platform) || !compatible(pkg.cpu, process.arch)) { if (optional) return; throw Error(`Incompatible dependency ${name}`); }
    if (excluded.includes(pkg.name)) throw Error(`Business/server dependency entered CLI closure: ${pkg.name}`);
    if (!rootPackages.has(name)) rootPackages.set(name, directory);
    let ancestor = parentTarget, visible;
    while (true) {
      visible = copied.get(join(ancestor, 'node_modules', name));
      if (visible || ancestor === target) break;
      ancestor = dirname(ancestor);
    }
    if (visible === directory) return;
    const destination = join(!visible && rootPackages.get(name) === directory ? target : parentTarget, 'node_modules', name);
    const previous = copied.get(destination);
    if (previous) { if (previous !== directory) throw Error(`Dependency collision at ${destination}`); return; }
    copied.set(destination, directory);
    const path = relative(target, destination);
    await mkdir(dirname(destination), { recursive: true });
    await cp(directory, destination, { recursive: true, dereference: true, filter: file => {
      const parts = relative(directory, file).split(/[\\/]/);
      return !parts.some(p => ['node_modules', 'test', 'tests', '__tests__', 'examples', '.git'].includes(p)) && !runtimePruningReason(pkg,relative(directory,file));
    } });
    records.push({ name: pkg.name, version: pkg.version, path: path.replaceAll('\\', '/') });
    for (const dependency of Object.keys(pkg.dependencies || {})) await copy(dependency, directory, destination, dependency in (pkg.optionalDependencies || {}));
    for (const dependency of Object.keys(pkg.optionalDependencies || {})) await copy(dependency, directory, destination, true);
    for (const dependency of Object.keys(pkg.peerDependencies || {})) {
      if (excluded.includes(dependency) && pkg.peerDependenciesMeta?.[dependency]?.optional) continue;
      await copy(dependency, directory, destination, true);
    }
  }
  source = resolve(source);
  target = resolve(target);
  for (const name of dependencies) rootPackages.set(name, await locate(name, source));
  for (const name of dependencies) await copy(name, source, target);
  return records.sort((a, b) => a.path.localeCompare(b.path));
}
