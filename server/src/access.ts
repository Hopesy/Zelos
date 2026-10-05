/** Every project and resource belongs to its creator's account. */
export function projectAccess(alias: string, param: string) {
  return `${alias}.owner_id=${param}`;
}
export function resourceAccess(table: string, param: string) {
  return `${table}.owner_id=${param}`;
}
