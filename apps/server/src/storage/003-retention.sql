-- 翻页游标持有旧修订号，删除后也不能复用。
DROP TRIGGER IF EXISTS preserve_history;
DROP TRIGGER IF EXISTS delete_message_history;
CREATE TABLE IF NOT EXISTS revisions (
  changeId INTEGER PRIMARY KEY, messageId TEXT, revision INTEGER, sortTime TEXT, entry TEXT
);
CREATE TABLE revisions_new (
  changeId INTEGER PRIMARY KEY AUTOINCREMENT, messageId TEXT NOT NULL, revision INTEGER NOT NULL,
  sortTime TEXT NOT NULL, entry TEXT NOT NULL, UNIQUE(messageId,revision)
);
INSERT INTO revisions_new SELECT changeId,messageId,revision,sortTime,entry FROM revisions;
DROP TABLE revisions;
ALTER TABLE revisions_new RENAME TO revisions;
CREATE INDEX revision_lookup ON revisions(messageId,changeId);
CREATE INDEX IF NOT EXISTS activity_message ON activity(messageId);

CREATE TABLE expired_undated (
  sourceId TEXT NOT NULL, identity TEXT NOT NULL, PRIMARY KEY(sourceId,identity)
) WITHOUT ROWID;
CREATE TRIGGER delete_message_history AFTER DELETE ON messages BEGIN
  DELETE FROM revisions WHERE messageId=old.id;
  DELETE FROM activity WHERE messageId=old.id;
  INSERT OR IGNORE INTO expired_undated
    SELECT old.sourceId,old.identity
    WHERE old.sourceId!='manual' AND json_extract(old.entry,'$.publishedAt') IS NULL;
END;
CREATE TRIGGER preserve_history BEFORE UPDATE OF entry ON messages
WHEN old.entry<>new.entry BEGIN
  INSERT INTO revisions(messageId,revision,sortTime,entry) VALUES(old.id,old.revision,old.sortTime,old.entry);
END;
