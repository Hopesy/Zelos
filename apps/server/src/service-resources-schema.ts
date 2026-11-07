import { z } from 'zod';

const name=z.string().min(1).max(64).regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
export const resourceReference=z.object({name,revision:z.number().int().positive()}).strict();
export const resourceProfileInput=z.object({
  name, expectedRevision:z.number().int().min(0),
  skills:z.array(z.object({id:z.uuid(),checksum:z.string().regex(/^[a-f0-9]{64}$/)}).strict()).max(30).default([]),
  mcp:z.array(z.object({id:z.string().min(1).max(100),version:z.number().int().positive()}).strict()).max(32).default([]),
  execution:z.discriminatedUnion('kind',[
    z.object({kind:z.literal('isolated')}).strict(),
    z.object({kind:z.literal('workspace'),workspaceId:z.uuid(),version:z.number().int().positive()}).strict(),
  ]),
}).strict();
export type ResourceReference=z.infer<typeof resourceReference>;
export const serviceResourcesSchema=`
CREATE TABLE IF NOT EXISTS service_resource_profiles (
 owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE, name text NOT NULL,
 revision integer NOT NULL, payload text NOT NULL, metadata jsonb NOT NULL,
 enabled boolean NOT NULL DEFAULT true, updated timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_id,name));
CREATE TABLE IF NOT EXISTS task_resource_bindings (
 task_id text PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
 owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 payload text NOT NULL, metadata jsonb NOT NULL, created timestamptz NOT NULL DEFAULT now());
`;
