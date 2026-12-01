// Follow-up composition and snapshot hash (gmail-integration §6), and the
// followup messages (cli-interface §3.4).
import { describe, expect, it } from 'vitest';
import { composeFollowup, type FollowupItem } from '../../src/followup/compose.js';
import type { StoredItem } from '../../src/ingest/types.js';
import { renderFollowup } from '../../src/render.js';

const person = { fullName: 'Sam Okafor', firstName: 'Sam' };
const sam = { rawName: 'Sam', fullName: 'Sam Okafor', resolution: 'resolved' as const, candidates: null };

function fi(over: Partial<StoredItem> = {}, sources: FollowupItem['sources'] = [{ title: 'Standup', meetingDate: '2026-09-02', fileName: 'a.md', line: 9 }]): FollowupItem {
  return {
    item: {
      id: 6,
      task: 'share the VPN guide',
      status: 'open',
      doneSource: null,
      doneAt: null,
      ownerStatus: 'resolved',
      unassignedLabel: null,
      dueStatus: 'none',
      dueDate: null,
      dueRaw: null,
      owners: [sam],
      source: 'a.md:9',
      ...over,
    },
    sources,
  };
}

describe('composeFollowup', () => {
  it('builds subject and body with due variants, shared owners and source lines', () => {
    const d = composeFollowup(
      person,
      'sam.okafor@example.com',
      [
        fi(),
        fi({ id: 10, task: 'snapshot the DB', dueStatus: 'unknown', dueRaw: 'before cutover' }),
        fi(
          { id: 2, task: 'agree on the API', dueStatus: 'resolved', dueDate: '2026-12-01', dueRaw: 'by Friday', owners: [sam, { rawName: 'Priya', fullName: null, resolution: 'ambiguous', candidates: ['Priya Nair', 'Priya Shah'] }] },
          [
            { title: 'Design review', meetingDate: '2026-09-18', fileName: 'b.md', line: 12 },
            { title: 'untitled', meetingDate: null, fileName: 'untitled.md', line: 2 },
          ],
        ),
      ],
      '2026-12-01',
    );
    expect(d.subject).toBe('Follow-up: your open action items (3)');
    expect(d.itemIds).toEqual([2, 10, 6]);
    expect(d.body).toBe(
      [
        'Hi Sam,',
        '',
        'Following up on action items from recent meetings that are still open for you (as of 2026-12-01):',
        '',
        '1. #2 agree on the API',
        '   Due: 2026-12-01 (due today)',
        '   Shared with: Priya? (Priya Nair|Priya Shah)',
        '   From: Design review, 2026-09-18 (b.md:12)',
        '         untitled, date unknown (untitled.md:2)',
        '',
        '2. #10 snapshot the DB',
        '   Due: unknown ("before cutover")',
        '   From: Standup, 2026-09-02 (a.md:9)',
        '',
        '3. #6 share the VPN guide',
        '   Due: not set',
        '   From: Standup, 2026-09-02 (a.md:9)',
        '',
        'Could you reply with a quick status for each, or let me know if any are already done?',
        '',
        'Thanks',
        '',
      ].join('\n'),
    );
  });

  it('the snapshot hash ignores the date but not the content (FR-FUP-07)', () => {
    const items = [fi({ dueStatus: 'resolved', dueDate: '2026-11-01', dueRaw: 'by Friday' })];
    const base = composeFollowup(person, 's@example.com', items, '2026-12-01').snapshotHash;
    expect(composeFollowup(person, 's@example.com', items, '2027-03-01').snapshotHash).toBe(base);
    expect(composeFollowup(person, 's@example.com', items.toReversed(), '2026-12-01').snapshotHash).toBe(base);
    const variants = [
      composeFollowup(person, 'other@example.com', items, '2026-12-01'),
      composeFollowup(person, 's@example.com', [fi({ dueStatus: 'resolved', dueDate: '2026-11-08', dueRaw: 'by Friday' })], '2026-12-01'),
      composeFollowup(person, 's@example.com', [fi({ task: 'share the new VPN guide', dueStatus: 'resolved', dueDate: '2026-11-01', dueRaw: 'by Friday' })], '2026-12-01'),
      composeFollowup(person, 's@example.com', [fi({ dueStatus: 'resolved', dueDate: '2026-11-01', dueRaw: 'by Friday' }, [{ title: 'X', meetingDate: null, fileName: 'c.md', line: 1 }])], '2026-12-01'),
      composeFollowup(person, 's@example.com', [fi({ dueStatus: 'resolved', dueDate: '2026-11-01', dueRaw: 'by Friday', owners: [sam, { rawName: 'Ana', fullName: 'Ana Lima', resolution: 'resolved', candidates: null }] })], '2026-12-01'),
    ];
    for (const v of variants) expect(v.snapshotHash).not.toBe(base);
    expect(base).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('renderFollowup', () => {
  it('nothing, unchanged and created (with and without a superseded draft)', () => {
    expect(renderFollowup({ kind: 'nothing', name: 'Rahul Mehta' })).toBe('Nothing to follow up: Rahul Mehta has no open action items.\n');
    expect(renderFollowup({ kind: 'unchanged', name: 'Priya Nair', count: 4, draftId: 'r-5829', createdAt: '2026-12-01T09:00:00.000Z' })).toBe(
      'A draft with the same 4 items already exists for Priya Nair (draft r-5829, created 2026-12-01).\nNothing to do. Use --force to create another.\n',
    );
    expect(renderFollowup({ kind: 'created', name: 'Sam Okafor', to: 's@example.com', count: 1, draftId: '(not reported)', superseded: null })).toBe(
      'Draft created in Gmail for Sam Okafor <s@example.com>: 1 open item\nDraft ID: (not reported)   It has NOT been sent; review and send it from Gmail Drafts.\n',
    );
  });

  it('every created message says the draft was NOT sent (S-8)', () => {
    const out = renderFollowup({ kind: 'created', name: 'A', to: 'a@example.com', count: 2, draftId: 'r-2', superseded: { draftId: 'r-1', createdAt: '2026-11-30T10:00:00Z' } });
    expect(out).toContain('It has NOT been sent');
    expect(out).toContain('Previous draft r-1 (2026-11-30) is now out of date; delete it from Gmail Drafts if not needed.');
  });
});
