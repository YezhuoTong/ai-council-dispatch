import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

export const now = () => new Date().toISOString()
export const uid = () => randomUUID()

const schema = `
CREATE TABLE projects (path TEXT PRIMARY KEY, createdAt TEXT NOT NULL);
CREATE TABLE conversations (
  id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(path), title TEXT NOT NULL,
  roleId TEXT NOT NULL, status TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);
CREATE TABLE tasks (
  id TEXT PRIMARY KEY, conversationId TEXT NOT NULL REFERENCES conversations(id), rootId TEXT NOT NULL,
  parentId TEXT REFERENCES tasks(id), roleId TEXT NOT NULL, runtime TEXT NOT NULL, project TEXT NOT NULL,
  title TEXT NOT NULL, depth INTEGER NOT NULL, status TEXT NOT NULL, sessionId TEXT, access TEXT NOT NULL,
  roleJson TEXT NOT NULL, allowedJson TEXT NOT NULL, specJson TEXT NOT NULL, createdAt TEXT NOT NULL
);
CREATE INDEX tasks_root ON tasks(rootId, parentId, status);
CREATE TABLE attempts (
  id TEXT PRIMARY KEY, taskId TEXT NOT NULL REFERENCES tasks(id), state TEXT NOT NULL, purpose TEXT NOT NULL,
  input TEXT NOT NULL, sessionId TEXT, turnId TEXT, executable TEXT, version TEXT, requestedModel TEXT,
  observedModel TEXT, modelSource TEXT, effort TEXT, access TEXT NOT NULL, cwd TEXT NOT NULL,
  contextJson TEXT, usageJson TEXT, finalText TEXT, createdAt TEXT NOT NULL, finishedAt TEXT
);
CREATE INDEX attempts_task ON attempts(taskId);
CREATE TABLE events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
  conversationId TEXT NOT NULL REFERENCES conversations(id), taskId TEXT NOT NULL REFERENCES tasks(id),
  attemptId TEXT REFERENCES attempts(id), runtime TEXT, sessionId TEXT, nativeEventId TEXT,
  type TEXT NOT NULL, payloadJson TEXT NOT NULL, createdAt TEXT NOT NULL
);
CREATE INDEX events_chat ON events(conversationId, seq);
CREATE TABLE outbox (
  parentId TEXT NOT NULL REFERENCES tasks(id), idemKey TEXT NOT NULL, specJson TEXT NOT NULL,
  taskId TEXT UNIQUE NOT NULL REFERENCES tasks(id), PRIMARY KEY(parentId, idemKey)
);
CREATE TABLE receipts (attemptId TEXT PRIMARY KEY REFERENCES attempts(id), receiptJson TEXT NOT NULL);
CREATE TABLE inbox (
  childId TEXT PRIMARY KEY REFERENCES tasks(id), parentId TEXT NOT NULL REFERENCES tasks(id),
  resultJson TEXT NOT NULL, consumedBy TEXT REFERENCES attempts(id)
);
CREATE TABLE artifacts (
  id TEXT PRIMARY KEY, conversationId TEXT NOT NULL, taskId TEXT NOT NULL REFERENCES tasks(id),
  attemptId TEXT NOT NULL REFERENCES attempts(id), path TEXT NOT NULL, frozenPath TEXT NOT NULL,
  sha256 TEXT NOT NULL, size INTEGER NOT NULL, partial INTEGER NOT NULL, UNIQUE(attemptId, path)
);
CREATE TABLE decisions (
  id TEXT PRIMARY KEY, conversationId TEXT NOT NULL, taskId TEXT NOT NULL REFERENCES tasks(id),
  attemptId TEXT NOT NULL REFERENCES attempts(id), status TEXT NOT NULL, detailJson TEXT NOT NULL, createdAt TEXT NOT NULL
);
CREATE TABLE notes (id INTEGER PRIMARY KEY, taskId TEXT NOT NULL REFERENCES tasks(id), text TEXT NOT NULL,
  deliveredTo TEXT REFERENCES attempts(id));
PRAGMA user_version=1;
`
const workspaceSchema = `
CREATE TABLE workspaces (taskId TEXT PRIMARY KEY REFERENCES tasks(id),source TEXT NOT NULL,cwd TEXT NOT NULL,
  baseline TEXT NOT NULL,state TEXT NOT NULL,integrationJson TEXT);
PRAGMA user_version=2;
`

export function decode(row) {
  if (!row) return row
  const result = {}
  for (const [k,v] of Object.entries(row)) {
    if (k.endsWith('Json')) result[k.slice(0,-4)] = v === null ? null : JSON.parse(v)
    else result[k] = v
  }
  return result
}

export class Journal {
  constructor(file) {
    mkdirSync(dirname(file), {recursive:true})
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;')
    const version = this.one('PRAGMA user_version').user_version
    if (version === 0) this.tx(() => this.db.exec(schema))
    if (version < 2) this.tx(() => this.db.exec(workspaceSchema))
    else if (version !== 2) throw Error('数据版本较新，无法打开')
  }
  one(sql,...values) { return decode(this.db.prepare(sql).get(...values)) }
  rows(sql,...values) { return this.db.prepare(sql).all(...values).map(decode) }
  run(sql,...values) { return this.db.prepare(sql).run(...values) }
  tx(work) {
    const nested = this.db.isTransaction
    this.db.exec(nested ? 'SAVEPOINT nested_work' : 'BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec(nested ? 'RELEASE nested_work' : 'COMMIT')
      return result
    } catch (error) {
      this.db.exec(nested ? 'ROLLBACK TO nested_work; RELEASE nested_work' : 'ROLLBACK')
      throw error
    }
  }
  event(task, attemptId, type, payload) {
    if(payload.nativeEventId && this.one('SELECT id FROM events WHERE taskId=? AND attemptId IS ? AND type=? AND nativeEventId=?',
      task.id,attemptId,type,payload.nativeEventId)) return
    this.run('INSERT INTO events(id,conversationId,taskId,attemptId,runtime,sessionId,nativeEventId,type,payloadJson,createdAt) VALUES(?,?,?,?,?,?,?,?,?,?)',
      uid(),task.conversationId,task.id,attemptId,task.runtime,payload.sessionId??task.sessionId??null,payload.nativeEventId??null,type,JSON.stringify(payload),now())
  }
  task(id) { return this.one('SELECT * FROM tasks WHERE id=?',id) }
  status(task, status, attemptId=null, text=status) {
    this.run('UPDATE tasks SET status=? WHERE id=?',status,task.id)
    if (!task.parentId) this.run('UPDATE conversations SET status=?,updatedAt=? WHERE id=?',status,now(),task.conversationId)
    this.event(task,attemptId,'status',{status,text})
  }
  attempt(task,purpose,input) {
    const id=uid()
    this.run('INSERT INTO attempts(id,taskId,state,purpose,input,sessionId,requestedModel,effort,access,cwd,createdAt) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      id,task.id,'queued',purpose,input,task.sessionId??null,task.role.model||null,task.role.effort||null,task.access,task.project,now())
    return id
  }
  snapshot() {
    return {
      conversations:this.rows('SELECT * FROM conversations ORDER BY updatedAt DESC, rowid DESC'),
      tasks:this.rows('SELECT * FROM tasks ORDER BY rowid'),
      attempts:this.rows('SELECT * FROM attempts ORDER BY rowid'),
      events:this.rows('SELECT * FROM events ORDER BY seq'),
      decisions:this.rows('SELECT * FROM decisions ORDER BY rowid'),
      artifacts:this.rows('SELECT * FROM artifacts ORDER BY rowid'),
      workspaces:this.rows('SELECT * FROM workspaces ORDER BY rowid'),
    }
  }
  close() {this.db.close()}
}
