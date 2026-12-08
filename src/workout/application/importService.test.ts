import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSet } from '../domain/testUtils';
import { openGymDb } from '../infrastructure/db';
import { createIdbPorts } from '../infrastructure/idbRepositories';
import { createImportService, type HistorySource } from './importService';
import { SyncError, type Ports, type PullResult } from './ports';

const URL = 'https://script.google.com/macros/s/abc/exec';
let dbN = 0;
let ports: Ports;
let requested: number;
let pull: ReturnType<typeof vi.fn>;

function service(result: PullResult | Error) {
  pull = vi.fn(async () => {
    if (result instanceof Error) throw result;
    return result;
  });
  return createImportService(ports, { pull } as HistorySource, () => (requested += 1));
}

beforeEach(async () => {
  dbN += 1;
  requested = 0;
  ports = createIdbPorts(await openGymDb(`import-test-${dbN}`));
});

describe('importFromSheet', () => {
  it('stores the Sheet history, queues it for upload, asks for a sync and summarizes', async () => {
    await ports.sets.save(makeSet({ id: 'local', updatedAt: 900 }));
    await ports.outbox.acknowledge(await ports.outbox.listPending());
    const svc = service({
      sets: [
        makeSet({ id: 'local', updatedAt: 100 }),
        makeSet({ id: 'a', updatedAt: 10 }),
        makeSet({ id: 'b', updatedAt: 10 }),
        makeSet({ id: 'ghost', deleted: true, updatedAt: 10 }),
      ],
      dropped: 2,
    });
    const summary = await svc.importFromSheet({ url: ` ${URL} `, token: ' secret ' });
    expect(summary).toEqual({ imported: 2, skipped: 1, tombstonesSkipped: 1, invalid: 2 });
    expect(pull).toHaveBeenCalledWith({ url: URL, token: 'secret' }); // no cursor: the full history
    expect((await ports.outbox.listPending()).map((e) => e.id).sort()).toEqual(['a', 'b']);
    expect(requested).toBe(1);
    expect(await ports.syncState.load()).toEqual({}); // nothing about the source is persisted
  });

  it('does not request a sync when nothing was written', async () => {
    const summary = await service({ sets: [], dropped: 0 }).importFromSheet({ url: URL, token: 't' });
    expect(summary.imported).toBe(0);
    expect(requested).toBe(0);
  });

  it('refuses a URL outside Apps Script before any request', async () => {
    const svc = service({ sets: [], dropped: 0 });
    await expect(svc.importFromSheet({ url: 'https://evil.example/exec', token: 't' })).rejects.toThrow(/script\.google\.com/);
    await expect(svc.importFromSheet({ url: URL, token: '  ' })).rejects.toBeInstanceOf(SyncError);
    expect(pull).not.toHaveBeenCalled();
  });

  it('passes gateway failures through and leaves local data untouched', async () => {
    const svc = service(new SyncError('Wrong token', true));
    await expect(svc.importFromSheet({ url: URL, token: 't' })).rejects.toThrow('Wrong token');
    expect(await ports.sets.listAll(true)).toEqual([]);
    expect(requested).toBe(0);
  });
});
