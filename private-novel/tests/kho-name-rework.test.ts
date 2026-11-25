import 'fake-indexeddb/auto';
import {describe,it,expect,beforeEach} from 'vitest';
import {db} from '../src/core/db';
import {saveBookNames} from '../src/features/names-convert/services/book-names';
import {readCommonNames,saveCommonNames2} from '../src/features/names-convert/services/common-names';
import {readEffectiveBookNames,readNameScope,readCommonNameValueMap,filterPrivateScopeNames} from '../src/features/names-convert/services/scoped-names';
import {saveConvertNames} from '../src/features/names-convert/services/convert-names';
import {ALBUM_NAMES_PREFIX,albumNameKey,albumNameSetting} from '../src/features/names-convert/services/album-name-schema';
import {validateSharedRecord} from '../src/features/sync-cloud/services/shared-state-schema';
import {formatNameList} from '../src/features/names-convert/services/name-format';
import {createNamePack,mergeEntriesIntoNameDraft,parsePackEntries,readNamePacks,saveNamePackContent} from '../src/features/names-convert/services/name-packs';

describe('Kho Name rework verification', () => {
  beforeEach(async () => {
    await db.books.clear();
    await db.chapters.clear();
    await db.names.clear();
    await db.dictionaries.clear();
    await db.settings.clear();
  });

  it('1. Verifies 13 direct book names source, preservation and draft loading', async () => {
    const bookId = 'book-13-direct';
    await db.books.put({
      id: bookId,
      title: 'Muộn Tam nhi mensaner',
      author: '',
      album: 'Muộn Tam nhi mensaner',
      status: 'ready',
      chapterCount: 1,
      charCount: 100,
      createdAt: 1,
      updatedAt: 1,
    });

    const entries13 = [
      ['付种位', 'gieo giống'],
      ['圣诞', 'Giáng sinh'],
      ['夫目前犯', 'phu trước mắt phạm'],
      ['开宫', 'khai cung'],
      ['弹软', 'căng nảy'],
      ['死库水', 'đồ bơi một mảnh'],
      ['缺少', 'thiếu'],
      ['翘挺', 'vểnh cao'],
      ['阿黑颜', 'ahegao'],
      ['狞腻耳', 'thì thầm nũng nịu bên tai'],
      ['测试1', 'nghĩa 1'],
      ['测试2', 'nghĩa 2'],
      ['测试3', 'nghĩa 3'],
    ];

    for (const [key, value] of entries13) {
      await db.names.put({ id: `${bookId}-${key}`, bookId, key, value });
    }

    // Direct names query
    const directRows = await db.names.where('bookId').equals(bookId).toArray();
    expect(directRows).toHaveLength(13);

    // Formatted draft for Name riêng tab
    const draftText = formatNameList(directRows);
    for (const [key, value] of entries13) {
      expect(draftText).toContain(`$${key}=${value}`);
    }

    // Merging a new entry does not delete existing entries
    await saveBookNames(bookId, '$新名=Tên mới');
    const updatedRows = await db.names.where('bookId').equals(bookId).toArray();
    expect(updatedRows).toHaveLength(14);
    expect(updatedRows.find(r => r.key === '新名')?.value).toBe('Tên mới');
    expect(updatedRows.find(r => r.key === '付种位')?.value).toBe('gieo giống');
  });

  it('2. Verifies empty Names2 flow: paste lines, file save, reload persistence and error handling', async () => {
    // Start with empty Names2
    expect(await db.dictionaries.get('names2')).toBeUndefined();
    expect(await readCommonNames('names2')).toEqual([]);

    // Error on invalid format
    await expect(saveCommonNames2('')).rejects.toThrow('Chưa có dòng Name hợp lệ');
    await expect(saveCommonNames2('khong_hop_le_khong_dau_bang')).rejects.toThrow('Chưa có dòng Name hợp lệ');

    // First item / multi-line save into empty Names2
    const count = await saveCommonNames2('$中文=Việt\n$测试=Thử nghiệm');
    expect(count).toBe(2);

    // Verify storage in db.dictionaries
    const dict = await db.dictionaries.get('names2');
    expect(dict).toBeDefined();
    expect(dict?.name).toBe('Names2.txt');
    expect(dict?.sha256).toMatch(/^[a-f0-9]{64}$/);

    // Simulated reload: readCommonNames reads back persisted entries
    const loadedAfterReload = await readCommonNames('names2');
    expect(loadedAfterReload).toEqual([
      { key: '中文', value: 'Việt' },
      { key: '测试', value: 'Thử nghiệm' },
    ]);

    // Subsequent merge: updating one line and omitting another keeps omitted line
    await saveCommonNames2('$中文=Tiếng Việt');
    const merged = await readCommonNames('names2');
    expect(merged).toEqual([
      { key: '中文', value: 'Tiếng Việt' },
      { key: '测试', value: 'Thử nghiệm' }, // preserved!
    ]);

    // Specific error if a line exceeds max length, without corrupting state
    await expect(saveCommonNames2('x'.repeat(300) + '=TooLong')).rejects.toThrow('quá dài');
    expect(await readCommonNames('names2')).toEqual(merged);
  });

  it('3. Verifies story with 0 direct Name in Album with Name: isolated storage and Convert reuse', async () => {
    const albumName = 'TacGiaTieuThuyet';
    const bookEmptyId = 'book-empty-names';
    const bookOtherId = 'book-other-in-album';

    await db.books.bulkPut([
      { id: bookEmptyId, title: 'Truyện Không Name', author: 'Tác giả', album: albumName, status: 'ready', chapterCount: 1, charCount: 50, createdAt: 1, updatedAt: 1 },
      { id: bookOtherId, title: 'Truyện Khác Cùng Album', author: 'Tác giả', album: albumName, status: 'ready', chapterCount: 1, charCount: 50, createdAt: 1, updatedAt: 1 },
    ]);

    // Store common Album names in db.settings
    const albumRecord1 = validateSharedRecord({ kind: 'album-name', key: albumNameKey(albumName, '宗门'), value: 'Tông môn chung' });
    const albumRecord2 = validateSharedRecord({ kind: 'album-name', key: albumNameKey(albumName, '灵石'), value: 'Linh thạch chung' });
    await db.settings.bulkPut([
      { key: albumNameSetting(albumRecord1.key), value: albumRecord1 },
      { key: albumNameSetting(albumRecord2.key), value: albumRecord2 },
    ]);

    // 1. Check direct names for bookEmpty: must be 0
    const directEmpty = await db.names.where('bookId').equals(bookEmptyId).toArray();
    expect(directEmpty).toHaveLength(0);

    // 2. Check Convert for bookEmpty: Album names must STILL apply!
    const effectiveEmpty = await readEffectiveBookNames(bookEmptyId);
    expect(effectiveEmpty).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: '宗门', value: 'Tông môn chung' }),
      expect.objectContaining({ key: '灵石', value: 'Linh thạch chung' }),
    ]));

    // 3. Save direct Name for bookEmpty: only updates bookEmpty in db.names
    await saveBookNames(bookEmptyId, '$主角=Nhân vật chính');
    const directAfter = await db.names.where('bookId').equals(bookEmptyId).toArray();
    expect(directAfter).toHaveLength(1);
    expect(directAfter[0].key).toBe('主角');

    // Album settings in db.settings are NOT modified
    const albumSettings = await db.settings.where('key').startsWith(ALBUM_NAMES_PREFIX).toArray();
    expect(albumSettings).toHaveLength(2);

    // Sibling book has 0 direct names in db.names (so its edit box in Name riêng is empty!)
    const directOther = await db.names.where('bookId').equals(bookOtherId).toArray();
    expect(directOther).toHaveLength(0);

    // Convert for bookEmpty now has BOTH its own direct name AND the album names
    const effectiveEmptyAfter = await readEffectiveBookNames(bookEmptyId);
    expect(effectiveEmptyAfter).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: '主角', value: 'Nhân vật chính' }),
      expect.objectContaining({ key: '宗门', value: 'Tông môn chung' }),
      expect.objectContaining({ key: '灵石', value: 'Linh thạch chung' }),
    ]));

    // Convert for bookOther applies Album common names (including shared album candidate),
    // but bookOther's direct names remain 0 (edit box in Name riêng remains empty).
    const effectiveOther = await readEffectiveBookNames(bookOtherId);
    expect(effectiveOther).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: '宗门', value: 'Tông môn chung' }),
      expect.objectContaining({ key: '灵石', value: 'Linh thạch chung' }),
    ]));
    expect(directOther).toHaveLength(0); // 0 Name riêng!

    // 4. Save into Names2: only updates db.dictionaries.names2
    await saveCommonNames2('$天下=Thiên hạ');
    const names2 = await readCommonNames('names2');
    expect(names2).toEqual([{ key: '天下', value: 'Thiên hạ' }]);

    // Confirm bookEmpty's direct names and Album names are completely untouched
    expect(await db.names.where('bookId').equals(bookEmptyId).toArray()).toHaveLength(1);
    expect(await db.settings.where('key').startsWith(ALBUM_NAMES_PREFIX).count()).toBe(2);
  });

  it('4. Verifies Name packs creation, reload persistence, deduplication, and non-overwriting merge into Reader draft', async () => {
    const pack1 = await createNamePack('Nhân vật Tam Quốc');
    const pack2 = await createNamePack('Địa danh', '$洛阳=Lạc Dương');
    expect(pack1.id).toBeTruthy();
    expect(pack2.id).not.toBe(pack1.id);

    await expect(saveNamePackContent(pack1.id, 'khong_hop_le')).rejects.toThrow('Chưa có dòng Name hợp lệ');

    const saved = await saveNamePackContent(pack1.id, '$刘备=Lưu Bị cũ\n$刘备=Lưu Bị\n$关羽=Quan Vũ');
    expect(saved.count).toBe(2);

    const reloaded = await readNamePacks();
    expect(reloaded).toHaveLength(2);
    expect(reloaded.find(p => p.id === pack1.id)?.content).toContain('$刘备=Lưu Bị');
    expect(reloaded.find(p => p.id === pack2.id)?.content).toBe('$洛阳=Lạc Dương');

    // Merge pack1 into a draft that already has an edited line and a saved book Name
    const currentDraft = '$刘备=Lưu Huyền Đức';
    const existingSaved = [{ key: '关羽', value: 'Quan Vân Trường' }];
    const merged = mergeEntriesIntoNameDraft(currentDraft, parsePackEntries(saved.pack.content), existingSaved);
    expect(merged.added).toBe(0);
    expect(merged.skipped).toBe(2);
    expect(merged.draft).toBe(currentDraft);

    // Add a new entry to pack1 and merge again -> only the new entry is appended
    const updatedPack = await saveNamePackContent(pack1.id, saved.pack.content + '\n$张飞=Trương Phi');
    const merged2 = mergeEntriesIntoNameDraft(currentDraft, parsePackEntries(updatedPack.pack.content), existingSaved);
    expect(merged2.added).toBe(1);
    expect(merged2.skipped).toBe(2);
    expect(merged2.draft).toBe('$刘备=Lưu Huyền Đức\n$张飞=Trương Phi');

    // Editing pack1 later never changes saved book Names
    await db.books.put({
      id: 'book-pack-test',
      title: 'Truyện thử Tập Name',
      author: '',
      status: 'ready',
      chapterCount: 1,
      charCount: 10,
      createdAt: 1,
      updatedAt: 1,
    });
    await saveBookNames('book-pack-test', merged2.draft);
    await saveNamePackContent(pack1.id, '$张飞=Dực Đức');
    const savedBookNames = await db.names.where('bookId').equals('book-pack-test').toArray();
    expect(savedBookNames.find(r => r.key === '张飞')?.value).toBe('Trương Phi');
  });

  it('5. Filters out common Names leaked into db.names while keeping book-specific overrides and effective Convert names', async () => {
    const bookId = 'book-common-leak';
    await db.books.put({
      id: bookId,
      title: 'Truyện có Name chung lẫn',
      author: '',
      status: 'ready',
      chapterCount: 1,
      charCount: 10,
      createdAt: 1,
      updatedAt: 1,
    });
    await db.dictionaries.put({
      kind: 'names',
      name: 'Names.txt',
      blob: new Blob(['肉穴=lồn thịt\n莽夫=mãng phu']),
      sha256: 'names-common-sha',
      updatedAt: 1,
    });
    await saveConvertNames('$陈洛=Trần Lạc');
    await saveCommonNames2('$肉棒=dương vật');

    await db.names.bulkPut([
      { id: '1', bookId, key: '翘挺', value: 'vểnh cao' },
      { id: '2', bookId, key: '陈洛', value: 'Trần Lạc' }, // exact duplicate of convert-name-list
      { id: '3', bookId, key: '肉穴', value: 'lồn thịt' }, // exact duplicate of Names.txt
      { id: '4', bookId, key: '肉棒', value: 'côn thịt' }, // book overrides Names2 with different meaning -> keep!
      { id: '5', bookId, key: '莽夫', value: 'Mãng Phu Riêng' }, // book overrides Names.txt -> keep!
    ]);

    const scope = await readNameScope(bookId);
    const commonMap = await readCommonNameValueMap();
    const filtered = filterPrivateScopeNames(scope.rows, commonMap);

    expect(filtered.hiddenCommonCount).toBe(2);
    expect(filtered.rows.map(r => `${r.key}=${r.value}`).sort()).toEqual([
      '翘挺=vểnh cao',
      '肉棒=côn thịt',
      '莽夫=Mãng Phu Riêng',
    ]);
    // Effective names for Convert/AI remain untouched
    expect(await readEffectiveBookNames(bookId)).toHaveLength(5);
  });
});
