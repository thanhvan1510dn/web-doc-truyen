export interface ReadingLock {
  id: string;
  salt: string;
  verifier: string;
}

export interface ReadingChange {
  next: ReadingLock | null;
}

export class ReadingLockedError extends Error {
  constructor(public readonly lockId: string) {
    super('Cần mở khóa bằng mật khẩu để đọc hoặc lưu nội dung này.');
    this.name = 'ReadingLockedError';
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const keys = new Map<string, CryptoKey>();
const prefix = 'reading-lock-v1:';

function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let offset = 0; offset < bytes.length; offset += 0x4000) {
    text += String.fromCharCode(...bytes.subarray(offset, offset + 0x4000));
  }
  return btoa(text);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
}

async function passwordKey(password: string, salt: string) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: 600_000, salt: fromBase64(salt) },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function seal(key: CryptoKey, text: string, context: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(context) }, key, encoder.encode(text)
  );
  return toBase64(iv) + ':' + toBase64(new Uint8Array(data));
}

async function unseal(key: CryptoKey, payload: string, context: string): Promise<string> {
  const [iv, data] = payload.split(':');
  const text = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(iv), additionalData: encoder.encode(context) }, key, fromBase64(data)
  );
  return decoder.decode(text);
}

export function sanitizeReadingLock(value: unknown): ReadingLock | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { id, salt, verifier } = value as Partial<ReadingLock>;
  return typeof id === 'string' && typeof salt === 'string' && typeof verifier === 'string'
    ? { id, salt, verifier }
    : undefined;
}

export async function createReadingLock(password: string): Promise<ReadingLock> {
  if (password.length < 8) throw new Error('Mật khẩu cần ít nhất 8 ký tự.');
  if (password.length > 256) throw new Error('Mật khẩu tối đa 256 ký tự.');
  const id = crypto.randomUUID();
  const salt = toBase64(crypto.getRandomValues(new Uint8Array(16)));
  const key = await passwordKey(password, salt);
  const verifier = await seal(key, id, 'verify:' + id);
  keys.set(id, key);
  return { id, salt, verifier };
}

export function hasReadingKey(lock: ReadingLock | undefined): boolean {
  return !lock || keys.has(lock.id);
}

export async function unlockReading(lock: ReadingLock, password: string): Promise<void> {
  try {
    if (!password || password.length > 256) throw new Error();
    const key = await passwordKey(password, lock.salt);
    if (await unseal(key, lock.verifier, 'verify:' + lock.id) !== lock.id) throw new Error();
    keys.set(lock.id, key);
  } catch {
    throw new Error('Mật khẩu không đúng.');
  }
}

export function forgetReadingKeys(): void {
  keys.clear();
}

export function contentLockId(content: string): string | undefined {
  return content.match(/^reading-lock-v1:([0-9a-f-]{36}):/)?.[1];
}

function getKey(lock: ReadingLock): CryptoKey {
  const key = keys.get(lock.id);
  if (!key) throw new ReadingLockedError(lock.id);
  return key;
}

export async function wrapContent(content: string, lock: ReadingLock, context: string): Promise<string> {
  return prefix + lock.id + ':' + await seal(getKey(lock), content, JSON.stringify([lock.id, context]));
}

export async function unwrapContent(content: string, lock: ReadingLock, context: string): Promise<string> {
  if (contentLockId(content) !== lock.id) throw new Error('Nội dung chương đang được cập nhật. Vui lòng thử lại.');
  return unseal(getKey(lock), content.slice(prefix.length + lock.id.length + 1), JSON.stringify([lock.id, context]));
}

export function chapterContext(storyId: string, chapterId: string): string {
  return JSON.stringify([storyId, chapterId]);
}

export async function encryptChapterContent(content: string, context: string, storyLock?: ReadingLock, chapterLock?: ReadingLock) {
  if (!content) return content;
  if (contentLockId(content)) {
    if (contentLockId(content) === (storyLock || chapterLock)?.id) return content;
    throw new Error('Mật khẩu của truyện hoặc chương vừa thay đổi. Vui lòng tải lại trang.');
  }
  let protectedContent = chapterLock ? await wrapContent(content, chapterLock, context) : content;
  if (storyLock) protectedContent = await wrapContent(protectedContent, storyLock, context);
  return protectedContent;
}

export async function decryptChapterContent(content: string, context: string, storyLock?: ReadingLock, chapterLock?: ReadingLock) {
  let clear = storyLock ? await unwrapContent(content, storyLock, context) : content;
  if (chapterLock) clear = await unwrapContent(clear, chapterLock, context);
  if (contentLockId(clear)) throw new Error('Nội dung chương đang được cập nhật. Vui lòng thử lại.');
  return clear;
}
