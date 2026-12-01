// Action-text parsing T-1 … T-7, including every worked example in
// functional-spec §1.5.
import { describe, expect, it } from 'vitest';
import { parseActionText, parseOccurrence, parseTableRow, type ActionContext } from '../../src/ingest/parseAction.js';
import type { ParsedAction } from '../../src/ingest/types.js';

const ctx: ActionContext = { aliases: new Set(['priya n.', 'priya s.', 'pn']) };

function parsed(text: string, c: ActionContext = ctx): ParsedAction {
  const r = parseActionText(text, c);
  if (!r.ok) throw new Error(`unexpected ${r.warning.code}`);
  return r.action;
}

const names = (a: ParsedAction) => ({
  ownerExpr: a.ownerExpr,
  owners: a.owners.map((t) => t.raw),
  collaborators: a.collaborators.map((t) => t.raw),
  groupLabel: a.groupLabel,
  task: a.task,
  dueRaw: a.due?.raw ?? null,
});

describe('worked examples (functional-spec §1.5)', () => {
  it.each([
    ['Priya N. to send revised quote to Acme — by Friday', 'Priya N.', ['Priya N.'], [], 'send revised quote to Acme', 'by Friday'],
    ['Sam to cut cloud costs by 10% — proposal by 2026-10-09', 'Sam', ['Sam'], [], 'cut cloud costs by 10% — proposal', 'by 2026-10-09'],
    ['Lena to run the customer survey, results due 15 October', 'Lena', ['Lena'], [], 'run the customer survey, results', 'due 15 October'],
    ['Meera to demo the portal to Acme on 2026-10-14', 'Meera', ['Meera'], [], 'demo the portal to Acme', 'on 2026-10-14'],
    ['Meera to follow up on the demo', 'Meera', ['Meera'], [], 'follow up on the demo', null],
    ['Karan to freeze invoice edits from 9 Oct', 'Karan', ['Karan'], [], 'freeze invoice edits from 9 Oct', null],
    ['Sam to snapshot the production DB before cutover', 'Sam', ['Sam'], [], 'snapshot the production DB', 'before cutover'],
    ['ACTION: Karan to circulate the offsite summary tomorrow', 'Karan', ['Karan'], [], 'circulate the offsite summary', 'tomorrow'],
    ['@anita: audit colour contrast on the dashboard by Mon', 'anita', ['@anita'], [], 'audit colour contrast on the dashboard', 'by Mon'],
    ['Anita & Rahul to agree on the component API by Wednesday', 'Anita & Rahul', ['Anita', 'Rahul'], [], 'agree on the component API', 'by Wednesday'],
    ['Lena (with Priya) to collect user feedback on the prototype by 2026-09-25', 'Lena (with Priya)', ['Lena'], ['Priya'], 'collect user feedback on the prototype', 'by 2026-09-25'],
  ])('%j', (text, ownerExpr, owners, collaborators, task, dueRaw) => {
    expect(names(parsed(text))).toEqual({ ownerExpr, owners, collaborators, groupLabel: null, task, dueRaw });
  });

  it('TBD to write the design-system changelog → group TBD, no due', () => {
    expect(names(parsed('TBD to write the design-system changelog'))).toEqual({
      ownerExpr: 'TBD',
      owners: [],
      collaborators: [],
      groupLabel: 'TBD',
      task: 'write the design-system changelog',
      dueRaw: null,
    });
  });

  it('table row Anita | Refresh the brand kit | 2026-10-09', () => {
    const r = parseTableRow({ owner: 'Anita', action: 'Refresh the brand kit', due: '2026-10-09' }, ctx);
    expect(r.ok && names(r.action)).toEqual({
      ownerExpr: 'Anita',
      owners: ['Anita'],
      collaborators: [],
      groupLabel: null,
      task: 'Refresh the brand kit',
      dueRaw: '2026-10-09',
    });
    expect(r.ok && r.action.due?.expr).toEqual({ kind: 'date', year: 2026, month: 10, day: 9, weekday: null });
  });
});

describe('owner expression (T-2 … T-5)', () => {
  it('T-2: a handle with or without a colon; the lookup name has no @', () => {
    const a = parsed('@anita audit contrast');
    expect(a.owners).toEqual([{ raw: '@anita', name: 'anita' }]);
    expect(a.task).toBe('audit contrast');
  });

  it.each([
    ['Priya Nair to fix it', ['Priya Nair']],
    ['Priya N to fix it', ['Priya N']],
    ['Anita and Rahul to fix it', ['Anita', 'Rahul']],
    ['Anita, Rahul & Sam to fix it', ['Anita', 'Rahul', 'Sam']],
    ['Anita/Rahul to fix it', ['Anita', 'Rahul']],
    ['PN to fix it', ['PN']], // configured alias (AC-OWN-12)
    ["Siobhan O'Neil to fix it", ["Siobhan O'Neil"]],
    ['Jean-Luc to fix it', ['Jean-Luc']],
    ['Need to fix the build', ['Need']], // name-shaped → surfaced as an owner (AC-OWN-13)
  ])('T-3: %j → owners %j', (text, owners) => {
    expect(parsed(text).owners.map((t) => t.raw)).toEqual(owners);
  });

  it('T-3 splits on the first ` to ` only', () => {
    expect(parsed('Priya to send the revised quote to Acme').task).toBe('send the revised quote to Acme');
  });

  it.each([
    ['Everyone to review the prototype', 'Everyone'],
    ['everybody to vote', 'everybody'],
    ['All to submit goals', 'All'],
    ['Team to decide on the launch date', 'Team'],
    ['The team to decide', 'The team'],
    ['Someone to update the CRM notes', 'Someone'],
    ['Somebody to call', 'Somebody'],
    ['Anyone to help', 'Anyone'],
    ['TBA to schedule', 'TBA'],
    ['N/A to close', 'N/A'],
    ['Unassigned to triage', 'Unassigned'],
    ['? to own the plan', '?'],
  ])('T-4: %j → unassigned with label %j', (text, label) => {
    const a = parsed(text);
    expect(a.owners).toEqual([]);
    expect(a.groupLabel).toBe(label);
  });

  it('a person next to a group word keeps the person and drops the label', () => {
    const a = parsed('Sam & Team to tidy up');
    expect(a.owners.map((t) => t.raw)).toEqual(['Sam']);
    expect(a.groupLabel).toBeNull();
  });

  it.each([
    'Book the venue',
    'Ask the team to review the doc',
    'update the docs to v2',
    'priya to fix it', // not capitalised and not an alias
    'Rahul said an overview doc would help to stop questions',
  ])('T-5: %j has no owner; the whole text is the task', (text) => {
    const a = parsed(text);
    expect(a).toMatchObject({ ownerExpr: null, owners: [], collaborators: [], groupLabel: null });
    expect(a.task).toBe(text);
  });

  it('a malformed (with …) part is not the owner grammar', () => {
    expect(parsed('Lena (with) to fix it').ownerExpr).toBeNull();
  });

  it('T-1 removes the ACTION: prefix in any case', () => {
    expect(names(parsed('action:   Sam to fix it'))).toMatchObject({ owners: ['Sam'], task: 'fix it' });
  });
});

describe('empty task (T-7)', () => {
  it.each(['Sam to by Friday', 'Sam to tomorrow', '@anita:', 'ACTION:', 'by Friday'])('%j → W_EMPTY_TASK', (text) => {
    expect(parseActionText(text, ctx)).toEqual({ ok: false, warning: { code: 'W_EMPTY_TASK' } });
  });

  it('a table row with an empty action cell → W_EMPTY_TASK', () => {
    expect(parseTableRow({ owner: 'Sam', action: '  ', due: 'Friday' }, ctx)).toEqual({ ok: false, warning: { code: 'W_EMPTY_TASK' } });
  });
});

describe('table rows (X-4)', () => {
  it('no due column or an empty due cell → no due date', () => {
    for (const due of [null, '', '  ']) {
      const r = parseTableRow({ owner: 'Sam', action: 'Order snacks', due }, ctx);
      expect(r.ok && r.action.due).toBeNull();
    }
  });

  it('a due cell outside grammar D is kept as an unparseable phrase', () => {
    const r = parseTableRow({ owner: 'Sam', action: 'Order snacks', due: 'next sprint' }, ctx);
    expect(r.ok && r.action.due).toEqual({ raw: 'next sprint', expr: null });
  });

  it('an empty owner cell → unassigned without a label; a group word → its label', () => {
    const empty = parseTableRow({ owner: '', action: 'Order snacks', due: null }, ctx);
    expect(empty.ok && empty.action).toMatchObject({ ownerExpr: null, owners: [], groupLabel: null });
    const team = parseTableRow({ owner: 'Team', action: 'Order snacks', due: null }, ctx);
    expect(team.ok && team.action).toMatchObject({ owners: [], groupLabel: 'Team' });
  });

  it('an owner cell that is not a list of names is kept as one token, never dropped', () => {
    const r = parseTableRow({ owner: 'the ops crew', action: 'Order snacks', due: null }, ctx);
    expect(r.ok && r.action.owners).toEqual([{ raw: 'the ops crew', name: 'the ops crew' }]);
  });

  it('parseOccurrence dispatches on the occurrence kind', () => {
    const base = { line: 1, rawText: '', ordinal: 1 } as const;
    expect(parseOccurrence({ ...base, kind: 'action_line', checked: false, text: 'ACTION: Sam to fix it' }, ctx)).toMatchObject({ ok: true });
    expect(parseOccurrence({ ...base, kind: 'table', checked: false, cells: { owner: 'Sam', action: 'Fix it', due: null } }, ctx)).toMatchObject({ ok: true });
  });
});
