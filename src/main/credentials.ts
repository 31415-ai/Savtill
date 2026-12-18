import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import type { SafeStorage } from 'electron';
import type { KeyStatus } from '../engine/desktop';
import { privateRoot, safePath, writeAtomic } from '../engine/artifacts/files';

type CryptoStore = Pick<
  SafeStorage,
  | 'encryptStringAsync'
  | 'decryptStringAsync'
  | 'isAsyncEncryptionAvailable'
  | 'getSelectedStorageBackend'
>;
const name = 'subq.enc';

export class Credentials {
  private readonly storage: CryptoStore;
  private readonly directory: string;
  private readonly env: () => string | undefined;
  private session?: string;
  private unreadable = false;
  private pending = Promise.resolve();

  constructor(
    dir: string,
    storage: CryptoStore,
    env = () => process.env.SUBQ_API_KEY?.trim() || undefined,
  ) {
    this.directory = privateRoot(dir);
    this.storage = storage;
    this.env = env;
  }
  private serialize<T>(operation: () => Promise<T>) {
    const next = this.pending.then(operation);
    this.pending = next.then(
      () => {},
      () => {},
    );
    return next;
  }
  private get path() {
    return safePath(this.directory, name);
  }
  private async canRemember() {
    try {
      if (
        process.platform === 'linux' &&
        ['basic_text', 'unknown'].includes(
          this.storage.getSelectedStorageBackend(),
        )
      )
        return false;
      return await this.storage.isAsyncEncryptionAvailable();
    } catch {
      return false;
    }
  }
  private async protect(value: string) {
    const encrypted = await this.storage.encryptStringAsync(value);
    writeAtomic(this.directory, name, encrypted);
  }
  private async saved() {
    if (!existsSync(this.path) || !(await this.canRemember())) return;
    try {
      const file = statSync(this.path);
      if (!file.isFile() || !file.size || file.size > 65536) {
        this.unreadable = true;
        return;
      }
      const decoded = await this.storage.decryptStringAsync(
        readFileSync(this.path),
      );
      const value = decoded.result.trim();
      this.unreadable = !value;
      if (value && decoded.shouldReEncrypt) {
        try {
          await this.protect(value);
        } catch {}
      }
      return value || undefined;
    } catch {
      this.unreadable = true;
      return;
    }
  }
  private async describe(): Promise<KeyStatus> {
    const canRemember = await this.canRemember();
    const source = this.env()
      ? 'env'
      : canRemember && !this.unreadable && existsSync(this.path)
        ? 'os'
        : this.session
          ? 'session'
          : 'none';
    return { canRemember, source };
  }
  status() {
    return this.serialize(() => this.describe());
  }
  get() {
    return this.serialize(
      async () => this.env() ?? this.session ?? this.saved(),
    );
  }
  set(input: { value: string }) {
    return this.serialize(async () => {
      const value = input.value.trim();
      if (
        !value ||
        value.length > 8192 ||
        [...value].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
      )
        throw new Error('INVALID_KEY');
      if (await this.canRemember()) {
        await this.protect(value);
        this.session = undefined;
      } else {
        rmSync(this.path, { force: true });
        this.session = value;
      }
      this.unreadable = false;
      return this.describe();
    });
  }
  clear() {
    return this.serialize(async () => {
      rmSync(this.path, { force: true });
      this.session = undefined;
      this.unreadable = false;
      return this.describe();
    });
  }
}
