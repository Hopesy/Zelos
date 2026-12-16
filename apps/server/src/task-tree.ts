/** All descendants including earlier attempts. $1 owns the tree rooted at $2. */
export const taskTreeSql = `WITH RECURSIVE scope AS (
  SELECT id,parent_task_id,0 AS depth FROM tasks WHERE owner_id=$1 AND id=$2
  UNION ALL SELECT t.id,t.parent_task_id,s.depth+1 FROM tasks t JOIN scope s ON t.parent_task_id=s.id WHERE t.owner_id=$1
)`;
