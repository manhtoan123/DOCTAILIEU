import {describe,expect,it} from 'vitest';
import {
  ACTIVE_ROOM_KEY,
  DARK_ROOM_ALBUM_KEY,
  readActiveRoom,
  readDarkRoomAlbum,
  resolveInitialRoomState,
  saveActiveRoom,
  saveDarkRoomAlbum,
} from '../src/features/library/services/active-room';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

describe('active-room persistence and initial route resolution', () => {
  it('defaults to main room when storage is empty or invalid', () => {
    const store = memoryStorage();
    expect(readActiveRoom(store)).toBe('main');
    store.setItem(ACTIVE_ROOM_KEY, 'unknown');
    expect(readActiveRoom(store)).toBe('main');
    expect(resolveInitialRoomState('/', '', 'main', null)).toEqual({
      route: {kind: 'library'},
      darkRoom: false,
      selectedAlbum: null,
      redirected: false,
    });
  });

  it('persists dark room and last album across reloads', () => {
    const store = memoryStorage();
    saveActiveRoom('dark', store);
    saveDarkRoomAlbum('Tác giả/Series', store);
    expect(readActiveRoom(store)).toBe('dark');
    expect(readDarkRoomAlbum(store)).toBe('Tác giả/Series');
    saveDarkRoomAlbum(null, store);
    expect(store.getItem(DARK_ROOM_ALBUM_KEY)).toBeNull();
    expect(readDarkRoomAlbum(store)).toBeNull();
  });

  it('reopens root URL directly into Phòng tối when last active room was dark', () => {
    expect(resolveInitialRoomState('/', '', 'dark', null)).toEqual({
      route: {kind: 'library', room: 'dark'},
      darkRoom: true,
      selectedAlbum: null,
      redirected: true,
    });
    expect(resolveInitialRoomState('/', '', 'dark', 'Tác giả/Series')).toEqual({
      route: {kind: 'library', room: 'dark', album: 'Tác giả/Series'},
      darkRoom: true,
      selectedAlbum: 'Tác giả/Series',
      redirected: true,
    });
  });

  it('keeps explicit /phong-toi routes in Phòng tối without redirecting', () => {
    expect(resolveInitialRoomState('/phong-toi', '', 'main', null)).toEqual({
      route: {kind: 'library', room: 'dark'},
      darkRoom: true,
      selectedAlbum: null,
      redirected: false,
    });
    expect(resolveInitialRoomState('/phong-toi', '?album=T%C3%A1c%20gi%E1%BA%A3', 'main', null)).toEqual({
      route: {kind: 'library', room: 'dark', album: 'Tác giả'},
      darkRoom: true,
      selectedAlbum: 'Tác giả',
      redirected: false,
    });
  });

  it('preserves active room and album when reloading non-library routes (settings, translate, reader)', () => {
    expect(resolveInitialRoomState('/settings/ai', '', 'dark', 'Tác giả')).toEqual({
      route: {kind: 'settings', group: 'ai'},
      darkRoom: true,
      selectedAlbum: 'Tác giả',
      redirected: false,
    });
    expect(resolveInitialRoomState('/dich-tam', '', 'dark', null)).toEqual({
      route: {kind: 'translate'},
      darkRoom: true,
      selectedAlbum: null,
      redirected: false,
    });
    expect(resolveInitialRoomState('/settings/appearance', '', 'main', 'Tác giả')).toEqual({
      route: {kind: 'settings', group: 'appearance'},
      darkRoom: false,
      selectedAlbum: null,
      redirected: false,
    });
  });
});
