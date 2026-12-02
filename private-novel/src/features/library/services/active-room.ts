import {parseReaderRoute,type ReaderRoute} from '../../reader/services/reader-route';

export type ActiveRoom = 'main' | 'dark';

export const ACTIVE_ROOM_KEY = 'thu-phong-active-room';
export const DARK_ROOM_ALBUM_KEY = 'thu-phong-dark-album';

export function readActiveRoom(storage: Pick<Storage,'getItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): ActiveRoom {
  try {
    return storage?.getItem(ACTIVE_ROOM_KEY) === 'dark' ? 'dark' : 'main';
  } catch {
    return 'main';
  }
}

export function saveActiveRoom(room: ActiveRoom, storage: Pick<Storage,'setItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): void {
  try {
    storage?.setItem(ACTIVE_ROOM_KEY, room);
  } catch {
    /* ignore storage quota / private mode */
  }
}

export function readDarkRoomAlbum(storage: Pick<Storage,'getItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): string | null {
  try {
    const value = storage?.getItem(DARK_ROOM_ALBUM_KEY)?.trim();
    return value ? value : null;
  } catch {
    return null;
  }
}

export function saveDarkRoomAlbum(album: string | null, storage: Pick<Storage,'setItem'|'removeItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): void {
  try {
    if (album?.trim()) storage?.setItem(DARK_ROOM_ALBUM_KEY, album.trim());
    else storage?.removeItem(DARK_ROOM_ALBUM_KEY);
  } catch {
    /* ignore storage quota / private mode */
  }
}

export interface InitialRoomState {
  route: ReaderRoute;
  darkRoom: boolean;
  selectedAlbum: string | null;
  redirected: boolean;
}

/**
 * Keeps Phòng tối and Thư phòng as independent persistent workspaces.
 * - Explicit `/phong-toi` URLs always open in Phòng tối.
 * - Opening `/` when the persisted room is `'dark'` reopens directly into Phòng tối (restoring last album if any).
 * - Non-library routes (`/settings/*`, `/dich-tam`, `/book/*`, `/read/*`, `/r/*`) keep the persisted active room across reloads.
 */
export function resolveInitialRoomState(
  pathname: string,
  search = '',
  storedRoom: ActiveRoom = readActiveRoom(),
  storedAlbum: string | null = readDarkRoomAlbum(),
): InitialRoomState {
  const parsed = parseReaderRoute(pathname, search);
  if (parsed.kind === 'library') {
    if (parsed.room === 'dark') {
      return {
        route: parsed,
        darkRoom: true,
        selectedAlbum: parsed.album ?? null,
        redirected: false,
      };
    }
    if (storedRoom === 'dark') {
      const restored: ReaderRoute = {
        kind: 'library',
        room: 'dark',
        ...(storedAlbum ? {album: storedAlbum} : {}),
      };
      return {
        route: restored,
        darkRoom: true,
        selectedAlbum: storedAlbum,
        redirected: true,
      };
    }
    return {
      route: parsed,
      darkRoom: false,
      selectedAlbum: null,
      redirected: false,
    };
  }
  const dark = storedRoom === 'dark';
  return {
    route: parsed,
    darkRoom: dark,
    selectedAlbum: dark ? storedAlbum : null,
    redirected: false,
  };
}
