UPDATE messages SET favorite=1 WHERE pending=1;

-- 同花顺跨栏目快讯只展示最早收录的记录，旧标记可能在其他栏目上。
UPDATE messages SET favorite=1 WHERE seq IN (
  SELECT min(seq) FROM messages
  WHERE json_extract(entry,'$.metadata.provider')='hithink'
  GROUP BY identity HAVING max(favorite)=1
);

ALTER TABLE messages DROP COLUMN pending;
ALTER TABLE messages DROP COLUMN ignored;
