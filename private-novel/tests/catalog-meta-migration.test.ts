import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {afterEach, describe, expect, it} from 'vitest';

const migration0024 = readFileSync(new URL('../migrations/0024_catalog_meta.sql', import.meta.url), 'utf8');

function setupTestDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE cloud_books (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      state TEXT NOT NULL,
      object_key TEXT NOT NULL UNIQUE,
      updated_at INTEGER NOT NULL,
      album TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE cloud_book_deletions (
      id TEXT PRIMARY KEY NOT NULL,
      deleted_at INTEGER NOT NULL
    );

    CREATE TABLE shared_state (
      id TEXT PRIMARY KEY NOT NULL,
      scope TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL,
      entity_key TEXT NOT NULL,
      record TEXT NOT NULL,
      revision INTEGER NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0,
      bytes INTEGER NOT NULL
    );
  `);
  db.exec(migration0024);
  return db;
}

describe('Migration 0024 catalog_meta triggers', () => {
  let db: DatabaseSync;

  afterEach(() => {
    if (db) db.close();
  });

  it('initializes catalog_meta with id=1 and revision=1', () => {
    db = setupTestDb();
    const row = db.prepare('SELECT id, revision FROM catalog_meta WHERE id = 1').get() as {id: number; revision: number};
    expect(row).toEqual({id: 1, revision: 1});
  });

  it('pending insert does NOT bump; pending -> ready bump; update without changes does NOT bump', () => {
    db = setupTestDb();
    const rev = () => (db.prepare('SELECT revision FROM catalog_meta WHERE id = 1').get() as {revision: number}).revision;

    expect(rev()).toBe(1);

    // 1. Insert as pending -> MUST NOT bump
    db.prepare(`
      INSERT INTO cloud_books (id, title, sha256, bytes, state, object_key, updated_at, album)
      VALUES ('book-1', 'Title 1', '${'a'.repeat(64)}', 100, 'pending', 'key-1', 1000, '')
    `).run();
    expect(rev()).toBe(1);

    // 2. Update without changing state or fields -> MUST NOT bump
    db.prepare(`
      UPDATE cloud_books SET object_key = 'key-1' WHERE id = 'book-1'
    `).run();
    expect(rev()).toBe(1);

    // 3. Update pending -> ready -> MUST bump
    db.prepare(`
      UPDATE cloud_books SET state = 'ready' WHERE id = 'book-1'
    `).run();
    expect(rev()).toBe(2);

    // 4. Update title while ready -> MUST bump
    db.prepare(`
      UPDATE cloud_books SET title = 'Title 1 Updated' WHERE id = 'book-1'
    `).run();
    expect(rev()).toBe(3);

    // 5. Update same values while ready -> MUST NOT bump
    db.prepare(`
      UPDATE cloud_books SET title = 'Title 1 Updated' WHERE id = 'book-1'
    `).run();
    expect(rev()).toBe(3);

    // 6. Direct INSERT with state='ready' -> MUST bump
    db.prepare(`
      INSERT INTO cloud_books (id, title, sha256, bytes, state, object_key, updated_at, album)
      VALUES ('book-2', 'Title 2', '${'b'.repeat(64)}', 200, 'ready', 'key-2', 2000, '')
    `).run();
    expect(rev()).toBe(4);
  });

  it('shared_state: chapter does NOT bump; kind=book DOES bump', () => {
    db = setupTestDb();
    const rev = () => (db.prepare('SELECT revision FROM catalog_meta WHERE id = 1').get() as {revision: number}).revision;

    expect(rev()).toBe(1);

    // 1. Insert chapter -> MUST NOT bump
    db.prepare(`
      INSERT INTO shared_state (id, scope, kind, entity_key, record, revision, deleted, bytes)
      VALUES ('rec-chapter', 'book-1', 'chapter', 'c1', '{}', 1, 0, 10)
    `).run();
    expect(rev()).toBe(1);

    // 2. Update chapter -> MUST NOT bump
    db.prepare(`
      UPDATE shared_state SET revision = 2 WHERE id = 'rec-chapter'
    `).run();
    expect(rev()).toBe(1);

    // 3. Insert progress -> MUST NOT bump
    db.prepare(`
      INSERT INTO shared_state (id, scope, kind, entity_key, record, revision, deleted, bytes)
      VALUES ('rec-progress', 'book-1', 'progress', '', '{}', 1, 0, 10)
    `).run();
    expect(rev()).toBe(1);

    // 4. Insert kind='book' -> MUST bump
    db.prepare(`
      INSERT INTO shared_state (id, scope, kind, entity_key, record, revision, deleted, bytes)
      VALUES ('rec-book-1', 'book-1', 'book', '', '{"value":{"title":"Renamed"}}', 1, 0, 50)
    `).run();
    expect(rev()).toBe(2);

    // 5. Update kind='book' -> MUST bump
    db.prepare(`
      UPDATE shared_state SET record = '{"value":{"title":"Renamed 2"}}', revision = 2 WHERE id = 'rec-book-1'
    `).run();
    expect(rev()).toBe(3);

    // 6. Delete kind='book' -> MUST bump
    db.prepare(`
      DELETE FROM shared_state WHERE id = 'rec-book-1'
    `).run();
    expect(rev()).toBe(4);
  });

  it('cloud_book_deletions: tombstone insert and delete DOES bump', () => {
    db = setupTestDb();
    const rev = () => (db.prepare('SELECT revision FROM catalog_meta WHERE id = 1').get() as {revision: number}).revision;

    expect(rev()).toBe(1);

    // 1. Insert deletion tombstone -> MUST bump
    db.prepare(`
      INSERT INTO cloud_book_deletions (id, deleted_at) VALUES ('book-1', 12345)
    `).run();
    expect(rev()).toBe(2);

    // 2. Delete deletion tombstone -> MUST bump
    db.prepare(`
      DELETE FROM cloud_book_deletions WHERE id = 'book-1'
    `).run();
    expect(rev()).toBe(3);
  });
});
