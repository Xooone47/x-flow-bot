import type { Context } from '../context'

export function retentionCutoff() {
  return new Date(Date.now() - 72 * 3600000).toISOString()
}

export function cleanMessages(ctx: Context) {
  // 同花顺跨栏目共用收藏，分栏查询仍需要每个栏目的记录。
  const result = ctx.db
    .prepare(
      `DELETE FROM messages WHERE sortTime < ? AND favorite=0 AND (
        json_extract(entry,'$.metadata.provider') IS NOT 'hithink' OR NOT EXISTS (
          SELECT 1 FROM messages sibling WHERE sibling.identity=messages.identity
          AND json_extract(sibling.entry,'$.metadata.provider')='hithink' AND sibling.favorite=1
        )
      ) RETURNING id`,
    )
    .all(retentionCutoff())
  if (result.length) ctx.notify({ type: 'messagesRemoved', ids: result.map((row) => String(row.id)) })
}
