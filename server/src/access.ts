/** Team resources require current membership, even for their original creator. */
export function projectAccess(alias: string, param: string) {
  return `((${alias}.team_id IS NULL AND ${alias}.owner_id=${param}) OR EXISTS(SELECT 1 FROM team_members tm WHERE tm.team_id=${alias}.team_id AND tm.user_id=${param}))`;
}
export function resourceAccess(table: string, param: string) {
  return `((${table}.project_id IS NULL AND ${table}.owner_id=${param}) OR EXISTS(SELECT 1 FROM projects p WHERE p.id=${table}.project_id AND ((${table}.owner_id=${param} AND p.team_id IS NULL) OR (p.team_id IS NOT NULL AND ${projectAccess("p", param)}))))`;
}
