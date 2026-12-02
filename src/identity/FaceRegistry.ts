import { assertEmbedding, type Enrollment } from './matching';
import type { RegistrationClient } from './RegistrationClient';

// A registered person on the wearer's device. Face descriptors and the name
// stay here; the platform service knows only `id` and its status.
export interface RegisteredPerson extends Enrollment {
  embeddings: Float32Array[];
  status: 'pending' | 'active';
  createdAt: number;
  approvedAt?: number;
  // Lets the wearer withdraw the registration on the service.
  deviceToken: string;
  // Kept so the wearer can resend the consent link while pending.
  approvalToken?: string;
}

export interface RegistryStorage {
  load(): Promise<RegisteredPerson[]>;
  put(person: RegisteredPerson): Promise<void>;
  delete(id: string): Promise<void>;
}

export class MemoryStorage implements RegistryStorage {
  private items = new Map<string, RegisteredPerson>();
  async load() { return [...this.items.values()]; }
  async put(person: RegisteredPerson) { this.items.set(person.id, person); }
  async delete(id: string) { this.items.delete(id); }
}

const DB = 'face-registry', STORE = 'people';

export class IndexedDbStorage implements RegistryStorage {
  private db?: Promise<IDBDatabase>;

  private open(): Promise<IDBDatabase> {
    return this.db ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('The face registry could not be opened.'));
    });
  }

  private async run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error ?? new Error('The face registry could not be updated.'));
      transaction.onabort = () => reject(transaction.error ?? new Error('The face registry update was cancelled.'));
    });
  }

  load() { return this.run<RegisteredPerson[]>('readonly', store => store.getAll()); }
  async put(person: RegisteredPerson) { await this.run('readwrite', store => store.put(person)); }
  async delete(id: string) { await this.run('readwrite', store => store.delete(id)); }
}

function validPerson(value: unknown): value is RegisteredPerson {
  const person = value as RegisteredPerson;
  try {
    if (typeof person?.id !== 'string' || typeof person.name !== 'string' || typeof person.deviceToken !== 'string') return false;
    if ((person.status !== 'pending' && person.status !== 'active') || !Number.isFinite(person.createdAt)) return false;
    if (!Array.isArray(person.embeddings) || !person.embeddings.length) return false;
    person.embeddings.forEach(assertEmbedding);
    return true;
  } catch { return false; }
}

// Without a recent successful sync, a revocation might not have arrived yet,
// so no one is exempted from blurring until the service is reachable again.
export const SYNC_INTERVAL_MS = 5000;
export const MAX_SYNC_AGE_MS = 60000;

export interface SyncResult { approved: string[]; ended: string[] }

export class FaceRegistry {
  private items: RegisteredPerson[] = [];
  private listeners = new Set<() => void>();
  private lastSyncedAt = -Infinity;
  syncError?: string;

  private constructor(private storage: RegistryStorage, private client: RegistrationClient, private now: () => number) {}

  static async open(client: RegistrationClient, storage: RegistryStorage = new IndexedDbStorage(), now = () => Date.now()): Promise<FaceRegistry> {
    const registry = new FaceRegistry(storage, client, now);
    // Corrupt records, and registrations made before consent was required, are
    // never treated as matches; their face data is deleted.
    const stored = await storage.load();
    for (const item of stored as unknown[]) {
      const id = (item as { id?: unknown } | null)?.id;
      if (!validPerson(item) && typeof id === 'string') await storage.delete(id).catch(() => {});
    }
    registry.items = stored.filter(validPerson).sort((a, b) => a.createdAt - b.createdAt);
    return registry;
  }

  people(): readonly RegisteredPerson[] { return this.items; }

  // What the blur policy may exempt, read on every frame: approved people,
  // and only while revocations are known to be current.
  exemptable(): readonly RegisteredPerson[] {
    if (this.now() - this.lastSyncedAt > MAX_SYNC_AGE_MS) return [];
    return this.items.filter(person => person.status === 'active');
  }

  isSyncCurrent(): boolean { return this.now() - this.lastSyncedAt <= MAX_SYNC_AGE_MS; }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  // Creates a pending registration. The person stays blurred until they
  // approve it themselves through the consent link.
  async add(name: string, embeddings: readonly Float32Array[]): Promise<RegisteredPerson> {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('Enter the person’s name.');
    if (!embeddings.length) throw new Error('Add at least one face sample.');
    embeddings.forEach(assertEmbedding);
    const created = await this.client.create();
    const person: RegisteredPerson = {
      id: created.id, name: trimmed, status: 'pending', createdAt: this.now(),
      deviceToken: created.deviceToken, approvalToken: created.approvalToken,
      embeddings: embeddings.map(sample => Float32Array.from(sample)),
    };
    try { await this.storage.put(person); }
    catch (error) { await this.client.revokeAsDevice(created.id, created.deviceToken).catch(() => {}); throw error; }
    this.items = [...this.items, person];
    this.emit();
    return person;
  }

  // Wearer-initiated removal: delete local face data first, then withdraw the
  // registration on the service. Local deletion never waits for the network.
  async remove(id: string): Promise<void> {
    const person = this.items.find(item => item.id === id);
    if (!person) return;
    await this.forget(id);
    await this.client.revokeAsDevice(id, person.deviceToken).catch(() => {
      // The registration is already unusable without local face data.
    });
  }

  private async forget(id: string) {
    const previous = this.items;
    this.items = this.items.filter(person => person.id !== id);
    if (this.items.length !== previous.length) this.emit();
    await this.storage.delete(id);
  }

  // Apply approvals and revocations from the service. Ended, expired, and
  // unknown registrations have their face data deleted from this device.
  async sync(): Promise<SyncResult> {
    const result: SyncResult = { approved: [], ended: [] };
    const ids = this.items.map(person => person.id);
    try {
      const statuses = ids.length ? await this.client.statuses(ids) : {};
      const syncedAt = this.now();
      for (const id of ids) {
        const person = this.items.find(item => item.id === id);
        if (!person) continue;
        const status = statuses[id] ?? 'unknown';
        if (status === 'active' && person.status === 'pending') {
          const updated: RegisteredPerson = { ...person, status: 'active', approvedAt: syncedAt, approvalToken: undefined };
          await this.storage.put(updated);
          this.items = this.items.map(item => item.id === id ? updated : item);
          result.approved.push(person.name);
        } else if (status !== 'active' && status !== 'pending') {
          await this.forget(id);
          result.ended.push(person.name);
        }
      }
      const wasCurrent = this.isSyncCurrent();
      this.lastSyncedAt = syncedAt;
      const hadError = this.syncError !== undefined;
      this.syncError = undefined;
      if (result.approved.length || result.ended.length || !wasCurrent || hadError) this.emit();
    } catch (error) {
      this.syncError = error instanceof Error ? error.message : 'Registration sync failed.';
      this.emit();
    }
    return result;
  }

  private emit() { for (const listener of this.listeners) listener(); }
}
