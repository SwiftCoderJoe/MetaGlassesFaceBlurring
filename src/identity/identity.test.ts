import { afterEach, describe, expect, it, vi } from 'vitest';
import { bestMatch, distance, EMBEDDING_SIZE } from './matching';
import { FaceRegistry, MAX_SYNC_AGE_MS, MemoryStorage } from './FaceRegistry';
import type { ReportedStatus } from './RegistrationClient';
import { eyeAngle } from './FaceEmbedder';
import { faceSample, SampleError } from './enroll';
import { RegisteredFacePolicy } from '../policies/IdentityPolicy';
import type { Embedder } from './FaceEmbedder';
import type { Detector, Face } from '../vision/types';

// Unit vector along one axis: distinct axes are sqrt(2) apart, identical ones 0.
const vector = (axis: number, scale = 1) => { const value = new Float32Array(EMBEDDING_SIZE); value[axis] = scale; return value; };
const face = (x: number, size = 0.2, keypoints = true): Face => ({
  box: { x, y: 0.2, width: size, height: size }, confidence: 0.9,
  ...(keypoints ? { keypoints: [{ x: x + 0.05, y: 0.25 }, { x: x + 0.15, y: 0.25 }] } : {}),
});
const source = { width: 1000, height: 1000 } as unknown as HTMLCanvasElement;

describe('face matching', () => {
  it('measures Euclidean distance and rejects mismatched sizes', () => {
    expect(distance(vector(0), vector(1))).toBeCloseTo(Math.SQRT2);
    expect(() => distance(vector(0), new Float32Array(3))).toThrow();
  });
  it('returns the closest registered sample only within the threshold', () => {
    const people = [{ id: 'a', name: 'A', embeddings: [vector(0)] }, { id: 'b', name: 'B', embeddings: [vector(1), vector(2)] }];
    expect(bestMatch(vector(2), people)?.person.name).toBe('B');
    expect(bestMatch(vector(3), people)).toBeNull();
    expect(bestMatch(vector(0), [])).toBeNull();
  });
});

// In-memory stand-in for the platform registration service.
function fakeService() {
  const statuses: Record<string, ReportedStatus> = {};
  let next = 0;
  const client = {
    create: vi.fn(async () => { const id = `r${++next}`; statuses[id] = 'pending'; return { id, deviceToken: `d-${id}`, approvalToken: `a-${id}` }; }),
    statuses: vi.fn(async (ids: string[]) => Object.fromEntries(ids.map(id => [id, statuses[id] ?? 'unknown'])) as Record<string, ReportedStatus>),
    revokeAsDevice: vi.fn(async (id: string) => { statuses[id] = 'revoked'; }),
  };
  return { client, statuses };
}
const openRegistry = (storage = new MemoryStorage(), service = fakeService(), now = () => Date.now()) =>
  FaceRegistry.open(service.client, storage, now).then(registry => ({ registry, service, storage }));
async function approved(registry: FaceRegistry, service: ReturnType<typeof fakeService>, name = 'Alex', sample = vector(0)) {
  const person = await registry.add(name, [sample]);
  service.statuses[person.id] = 'active';
  await registry.sync();
  return person;
}

describe('face registry', () => {
  it('requires a name and valid samples', async () => {
    const { registry, service } = await openRegistry();
    await expect(registry.add(' ', [vector(0)])).rejects.toThrow();
    await expect(registry.add('A', [])).rejects.toThrow();
    await expect(registry.add('A', [new Float32Array(3)])).rejects.toThrow();
    expect(registry.people()).toEqual([]);
    expect(service.client.create).not.toHaveBeenCalled();
  });
  it('keeps new registrations pending and unexempted until the person approves', async () => {
    const { registry, service } = await openRegistry();
    const person = await registry.add('  Alex ', [vector(0)]);
    expect(person).toMatchObject({ name: 'Alex', status: 'pending', approvalToken: 'a-r1' });
    await registry.sync();
    expect(registry.exemptable()).toEqual([]);
    service.statuses[person.id] = 'active';
    expect((await registry.sync()).approved).toEqual(['Alex']);
    expect(registry.exemptable().map(item => item.name)).toEqual(['Alex']);
    expect(registry.people()[0].approvalToken).toBeUndefined();
  });
  it('deletes local face data when the person revokes, declines, or the registration expires or disappears', async () => {
    const { registry, service, storage } = await openRegistry();
    const ids = [];
    for (const name of ['A', 'B', 'C', 'D']) ids.push((await approved(registry, service, name)).id);
    Object.assign(service.statuses, { [ids[0]]: 'revoked', [ids[1]]: 'expired' });
    delete service.statuses[ids[2]];
    expect((await registry.sync()).ended).toEqual(['A', 'B', 'C']);
    expect(registry.people().map(person => person.name)).toEqual(['D']);
    expect((await storage.load()).map(person => person.name)).toEqual(['D']);
  });
  it('exempts no one while revocations cannot be confirmed', async () => {
    let now = 1000;
    const { registry, service } = await openRegistry(undefined, undefined, () => now);
    await approved(registry, service);
    expect(registry.exemptable()).toHaveLength(1);
    service.client.statuses.mockRejectedValue(new Error('offline'));
    now += MAX_SYNC_AGE_MS + 1;
    await registry.sync();
    expect(registry.syncError).toBe('offline');
    expect(registry.exemptable()).toEqual([]);
    expect(registry.people()).toHaveLength(1);
  });
  it('removes local data first and withdraws the registration even when offline', async () => {
    const { registry, service, storage } = await openRegistry();
    const person = await approved(registry, service);
    service.client.revokeAsDevice.mockRejectedValueOnce(new Error('offline'));
    await registry.remove(person.id);
    expect(registry.people()).toEqual([]);
    expect(await storage.load()).toEqual([]);
    expect(service.client.revokeAsDevice).toHaveBeenCalledWith(person.id, person.deviceToken);
  });
  it('deletes corrupt or pre-consent stored records', async () => {
    const storage = new MemoryStorage();
    await storage.put({ id: 'x', name: 'Bad', status: 'active', createdAt: 1, deviceToken: 't', embeddings: [new Float32Array(5)] });
    await storage.put({ id: 'y', name: 'Old', consentedAt: 1, embeddings: [vector(0)] } as never);
    expect((await openRegistry(storage)).registry.people()).toEqual([]);
    expect(await storage.load()).toEqual([]);
  });
});

describe('registered-face blur policy', () => {
  const setup = async (embed: Embedder['embed']) => {
    const { registry, service } = await openRegistry();
    const embedder = { embed: vi.fn(embed) };
    const exemptable = { people: () => registry.exemptable() };
    const add = (name = 'Alex') => approved(registry, service, name);
    return { registry, embedder, add, exemptable, policy: new RegisteredFacePolicy(exemptable, embedder) };
  };

  it('blurs everyone without loading the model when no one is registered', async () => {
    const { policy, embedder } = await setup(async () => vector(0));
    expect(await policy.decide(source, [face(0.1)])).toEqual([{ exempt: false }]);
    expect(embedder.embed).not.toHaveBeenCalled();
  });
  it('does not exempt a registered person who has not approved yet', async () => {
    const { registry, policy } = await setup(async () => vector(0));
    await registry.add('Alex', [vector(0)]);
    expect((await policy.decide(source, [face(0.1)]))[0].exempt).toBe(false);
  });
  it('exempts only matching faces', async () => {
    const { add, policy } = await setup(async (_s, f) => vector(f.box.x < 0.5 ? 0 : 1));
    await add();
    const decisions = await policy.decide(source, [face(0.1), face(0.6)]);
    expect(decisions.map(d => d.exempt)).toEqual([true, false]);
    expect(decisions[0].name).toBe('Alex');
  });
  it('keeps faces blurred when recognition fails, keypoints are missing, or a face is too small', async () => {
    const { add, policy, embedder } = await setup(async () => { throw new Error('model failed'); });
    await add();
    expect((await policy.decide(source, [face(0.1)]))[0].exempt).toBe(false);
    expect(policy.lastError).toBe('model failed');
    embedder.embed.mockResolvedValue(vector(0));
    expect((await policy.decide(source, [face(0.1, 0.2, false), face(0.6, 0.02)])).map(d => d.exempt)).toEqual([false, false]);
  });
  it('limits recognition work per frame and leaves the rest blurred', async () => {
    const { add, embedder, exemptable } = await setup(async () => vector(0));
    await add();
    const policy = new RegisteredFacePolicy(exemptable, embedder, { maxFaces: 1 });
    const decisions = await policy.decide(source, [face(0.1, 0.1), face(0.5, 0.3)]);
    expect(decisions.map(d => d.exempt)).toEqual([false, true]);
    expect(embedder.embed).toHaveBeenCalledTimes(1);
  });
  it('applies a removal that happens during recognition', async () => {
    let registry!: FaceRegistry;
    const { registry: created, policy, add } = await setup(async () => { await registry.remove(registry.people()[0].id); return vector(0); });
    registry = created;
    await add();
    expect((await policy.decide(source, [face(0.1)]))[0].exempt).toBe(false);
  });
});

describe('face alignment', () => {
  it('uses image left-to-right eye order and clamps extreme angles', () => {
    const level = face(0.1);
    expect(eyeAngle(level, 100, 100)).toBe(0);
    expect(eyeAngle({ ...level, keypoints: [...level.keypoints!].reverse() }, 100, 100)).toBe(0);
    expect(eyeAngle({ ...level, keypoints: [{ x: 0.1, y: 0.1 }, { x: 0.11, y: 0.9 }] }, 100, 100)).toBeCloseTo(Math.PI / 4);
    expect(eyeAngle({ ...level, keypoints: undefined }, 100, 100)).toBe(0);
  });
});

describe('enrollment sampling', () => {
  afterEach(() => vi.unstubAllGlobals());

  const bitmap = { width: 1280, height: 720 } as unknown as ImageBitmap;
  const makeDetector = (faces: Face[]): Detector => ({
    initialize: vi.fn().mockResolvedValue(undefined),
    detect: vi.fn().mockResolvedValue({ frameId: 3, faces, inferenceMs: 5 }),
    dispose: vi.fn(),
  });

  it('embeds a single clear aligned face and forwards timestamp', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async s => s));
    const expected = vector(0);
    const detector = makeDetector([face(0.2, 0.2)]);
    const embedder: Embedder = { embed: vi.fn().mockResolvedValue(expected) };
    await expect(faceSample(bitmap, detector, embedder, 3, 450)).resolves.toBe(expected);
    expect(detector.detect).toHaveBeenCalledWith(bitmap, 3, 450);
    expect(embedder.embed).toHaveBeenCalledWith(bitmap, expect.objectContaining({ confidence: 0.9 }));
  });

  it('rejects empty, multi-face, unaligned, and small samples', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async s => s));
    const embedder: Embedder = { embed: vi.fn() };
    await expect(faceSample(bitmap, makeDetector([]), embedder, 3)).rejects.toThrow(SampleError);
    await expect(faceSample(bitmap, makeDetector([face(0.1), face(0.6)]), embedder, 3)).rejects.toThrow('More than one face');
    await expect(faceSample(bitmap, makeDetector([face(0.2, 0.2, false)]), embedder, 3)).rejects.toThrow('aligned');
    await expect(faceSample(bitmap, makeDetector([face(0.2, 0.05)]), embedder, 3)).rejects.toThrow('too small');
    expect(embedder.embed).not.toHaveBeenCalled();
  });
});
