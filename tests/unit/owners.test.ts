// Owner resolution O-1 … O-8 (acceptance-criteria §2.5).
import { describe, expect, it } from 'vitest';
import { aggregateOwnerStatus, buildRoster, compareNames, lookupName, personFromName, resolveOwners } from '../../src/ingest/owners.js';
import { parseActionText } from '../../src/ingest/parseAction.js';
import type { OwnerResolution, ParsedAction } from '../../src/ingest/types.js';

const FIXTURE_PEOPLE = [
  'Priya Nair', 'Priya Shah', 'Rahul Mehta', 'Rahul Verma', 'Anita Desai',
  'Sam Okafor', 'Karan Joshi', 'Lena Fischer', 'Meera Iyer',
];
const FIXTURE_ALIASES: [string, string][] = [['Priya N.', 'Priya Nair'], ['Priya S.', 'Priya Shah']];
const roster = buildRoster(FIXTURE_PEOPLE, FIXTURE_ALIASES);
const aliasesOf = (r: typeof roster) => new Set(r.aliases.keys());

function action(text: string, r = roster): ParsedAction {
  const p = parseActionText(text, { aliases: aliasesOf(r) });
  if (!p.ok) throw new Error('empty task');
  return p.action;
}

/** A token as `Name`, `?A|B` (ambiguous) or `raw?` (unknown). */
function show(t: OwnerResolution['owners'][number]): string {
  return t.resolution === 'resolved' ? t.person.fullName : t.resolution === 'ambiguous' ? `?${t.candidates.join('|')}` : `${t.raw}?`;
}

/** Compact view: status, owners, collaborators, label, warnings. */
function view(res: OwnerResolution) {
  return {
    status: res.ownerStatus,
    owners: res.owners.map(show),
    collaborators: res.collaborators.map(show),
    label: res.unassignedLabel,
    warnings: res.warnings.map((w) => w.code),
  };
}

const resolve = (text: string, attendees: string[] | null, r = roster) => view(resolveOwners(action(text, r), r, attendees));

const MEET_0901 = ['Priya Nair', 'Rahul Mehta', 'Anita Desai', 'Sam Okafor'];
const MEET_0917 = ['Karan Joshi', 'Sam Okafor', 'Rahul Verma', 'Priya Shah', 'Priya Nair'];
const MEET_0918 = ['Anita Desai', 'Rahul Mehta', 'Priya Nair', 'Lena Fischer'];

describe('acceptance-criteria §2.5', () => {
  it('AC-OWN-01: the only Priya attending resolves', () => {
    expect(resolve('Priya to send it', MEET_0901)).toEqual({ status: 'resolved', owners: ['Priya Nair'], collaborators: [], label: null, warnings: [] });
  });

  it('AC-OWN-02: two Priyas attending → ambiguous, never resolved', () => {
    expect(resolve('Priya to sign off', MEET_0917)).toEqual({
      status: 'ambiguous',
      owners: ['?Priya Nair|Priya Shah'],
      collaborators: [],
      label: null,
      warnings: ['W_OWNER_AMBIGUOUS'],
    });
  });

  it('AC-OWN-03: `Priya S.` / `Priya N.` disambiguate, with or without the configured aliases', () => {
    expect(resolve('Priya S. to run tests', MEET_0917).owners).toEqual(['Priya Shah']);
    expect(resolve('Priya N. to notify customers', MEET_0917).owners).toEqual(['Priya Nair']);
    const noAliases = buildRoster(FIXTURE_PEOPLE);
    expect(resolve('Priya S. to run tests', MEET_0917, noAliases)).toMatchObject({ owners: ['Priya Shah'], warnings: [] });
    expect(resolve('Priya N. to notify', MEET_0917, noAliases)).toMatchObject({ owners: ['Priya Nair'], warnings: [] });
  });

  it('AC-OWN-04: no attendee list, two Rahuls in the roster → ambiguous', () => {
    expect(resolve('Rahul to rebase', null)).toMatchObject({ status: 'ambiguous', owners: ['?Rahul Mehta|Rahul Verma'], warnings: ['W_OWNER_AMBIGUOUS'] });
  });

  it('AC-OWN-05: no attendee list, one Sam in the roster → resolved + W_OWNER_ROSTER', () => {
    const res = resolveOwners(action('Sam to rotate the credentials'), roster, null);
    expect(view(res)).toMatchObject({ status: 'resolved', owners: ['Sam Okafor'], warnings: ['W_OWNER_ROSTER'] });
    expect(res.warnings).toEqual([{ code: 'W_OWNER_ROSTER', raw: 'Sam', fullName: 'Sam Okafor' }]);
  });

  it('AC-OWN-06: a handle resolves like a first name', () => {
    expect(resolve('@anita: audit contrast', MEET_0918)).toMatchObject({ status: 'resolved', owners: ['Anita Desai'], warnings: [] });
  });

  it('AC-OWN-07: co-owners are resolved one by one', () => {
    expect(resolve('Anita & Rahul to agree on the API', MEET_0918)).toMatchObject({ status: 'resolved', owners: ['Anita Desai', 'Rahul Mehta'] });
  });

  it('AC-OWN-08: a collaborator is resolved but does not count as an owner', () => {
    expect(resolve('Lena (with Priya) to collect feedback', MEET_0918)).toEqual({
      status: 'resolved',
      owners: ['Lena Fischer'],
      collaborators: ['Priya Nair'],
      label: null,
      warnings: [],
    });
  });

  it.each(['Everyone', 'Team', 'Someone', 'TBD'])('AC-OWN-09: %s → unassigned with that label', (word) => {
    expect(resolve(`${word} to review it`, MEET_0918)).toEqual({ status: 'unassigned', owners: [], collaborators: [], label: word, warnings: [] });
  });

  it('AC-OWN-10: no owner at all → unassigned, label null, task = full text', () => {
    const a = action('Book the venue');
    expect(a.task).toBe('Book the venue');
    expect(view(resolveOwners(a, roster, MEET_0918))).toEqual({ status: 'unassigned', owners: [], collaborators: [], label: null, warnings: [] });
  });

  it('AC-OWN-11: a name that matches nobody → unknown + W_OWNER_UNKNOWN, and no person is created', () => {
    const small = buildRoster(['Ana Lima']);
    const res = resolveOwners(action('Bob to fix it', small), small, ['Ana Lima']);
    expect(view(res)).toEqual({ status: 'unknown', owners: ['Bob?'], collaborators: [], label: null, warnings: ['W_OWNER_UNKNOWN'] });
    expect(res.warnings).toEqual([{ code: 'W_OWNER_UNKNOWN', raw: 'Bob' }]);
    expect(small.people.map((p) => p.fullName)).toEqual(['Ana Lima']);
  });

  it('AC-OWN-12: a configured alias resolves', () => {
    const r = buildRoster(FIXTURE_PEOPLE, [['PN', 'Priya Nair']]);
    expect(resolve('PN to fix it', MEET_0917, r)).toMatchObject({ status: 'resolved', owners: ['Priya Nair'], warnings: [] });
  });

  it('AC-OWN-13: `Need to fix the build` surfaces an unknown owner "Need"', () => {
    const small = buildRoster(['Ana Lima']);
    expect(resolve('Need to fix the build', ['Ana Lima'], small)).toMatchObject({ status: 'unknown', owners: ['Need?'], warnings: ['W_OWNER_UNKNOWN'] });
  });

  it('AC-OWN-14: candidates are alphabetical even when attendees list Priya Shah first', () => {
    const res = resolveOwners(action('Priya to sign off'), roster, ['Priya Shah', 'Priya Nair']);
    expect(res.warnings).toEqual([{ code: 'W_OWNER_AMBIGUOUS', raw: 'Priya', candidates: ['Priya Nair', 'Priya Shah'] }]);
  });
});

describe('O-3 … O-8 details', () => {
  it('O-3: full names and aliases resolve case-insensitively, even when not attending, without a warning', () => {
    expect(view(resolveOwners({ ownerExpr: 'x', owners: [{ raw: 'priya shah', name: 'priya shah' }], collaborators: [], groupLabel: null, task: 't', due: null }, roster, MEET_0901))).toMatchObject({
      owners: ['Priya Shah'],
      warnings: [],
    });
    expect(lookupName('PRIYA S.', roster, []).resolution).toMatchObject({ resolution: 'resolved' });
  });

  it('O-4: `First L.` prefers attendees, then the roster (with a warning), else unknown', () => {
    const r = buildRoster(['Priya Nair', 'Priya Naidu', 'Priya Shah']);
    expect(resolve('Priya N. to fix it', ['Priya Nair'], r)).toMatchObject({ owners: ['Priya Nair'], warnings: [] });
    expect(resolve('Priya N. to fix it', ['Priya Shah'], r)).toMatchObject({ status: 'ambiguous', owners: ['?Priya Naidu|Priya Nair'] });
    expect(resolve('Priya S. to fix it', [], r)).toMatchObject({ owners: ['Priya Shah'], warnings: ['W_OWNER_ROSTER'] });
    expect(resolve('Priya K. to fix it', [], r)).toMatchObject({ status: 'unknown', warnings: ['W_OWNER_UNKNOWN'] });
  });

  it('O-5: an attendee match wins over other roster people with the same first name', () => {
    expect(resolve('Rahul to fix it', ['Rahul Verma'])).toMatchObject({ owners: ['Rahul Verma'], warnings: [] });
  });

  it('O-5: a first name not attending but unique in the roster resolves with W_OWNER_ROSTER', () => {
    expect(resolve('Meera to call Acme', MEET_0901)).toMatchObject({ owners: ['Meera Iyer'], warnings: ['W_OWNER_ROSTER'] });
  });

  it('O-6: a multi-word name not in the roster is unknown, even if the first name exists', () => {
    expect(resolve('Priya Patel to fix it', MEET_0901)).toMatchObject({ status: 'unknown', owners: ['Priya Patel?'] });
  });

  it('O-7: candidates appear in the warning in alphabetical order', () => {
    const res = resolveOwners(action('Rahul to fix it'), roster, ['Rahul Verma', 'Rahul Mehta']);
    expect(res.warnings).toEqual([{ code: 'W_OWNER_AMBIGUOUS', raw: 'Rahul', candidates: ['Rahul Mehta', 'Rahul Verma'] }]);
  });

  it('O-8: ambiguous beats unknown beats resolved; collaborators never count', () => {
    expect(resolve('Anita & Priya to prepare X', MEET_0917.concat('Anita Desai')).status).toBe('ambiguous'); // E50
    expect(resolve('Anita & Bob to prepare X', ['Anita Desai']).status).toBe('unknown');
    expect(resolve('Anita (with Bob) to prepare X', ['Anita Desai'])).toMatchObject({ status: 'resolved', collaborators: ['Bob?'], warnings: ['W_OWNER_UNKNOWN'] });
    expect(aggregateOwnerStatus([])).toBe('unassigned');
  });

  it('warnings follow written order: owners first, then collaborators', () => {
    const res = resolveOwners(action('Bob & Priya (with Meera) to fix it'), roster, MEET_0917);
    expect(res.warnings.map((w) => w.code)).toEqual(['W_OWNER_UNKNOWN', 'W_OWNER_AMBIGUOUS', 'W_OWNER_ROSTER']);
  });
});

describe('roster helpers', () => {
  it('splits full names into first and last names', () => {
    expect(personFromName('  Priya   Nair ')).toEqual({ fullName: 'Priya Nair', firstName: 'Priya', lastName: 'Nair' });
    expect(personFromName('Cher')).toEqual({ fullName: 'Cher', firstName: 'Cher', lastName: null });
    expect(personFromName('Anne Marie Smith')).toEqual({ fullName: 'Anne Marie Smith', firstName: 'Anne', lastName: 'Marie Smith' });
  });

  it('de-duplicates people case-insensitively and ignores aliases for unknown people', () => {
    const r = buildRoster(['Priya Nair', 'priya nair', 'Sam Okafor'], [['PN', 'Priya Nair'], ['XX', 'Nobody Here']]);
    expect(r.people.map((p) => p.fullName)).toEqual(['Priya Nair', 'Sam Okafor']);
    expect([...r.aliases]).toEqual([['pn', 'Priya Nair']]);
  });

  it('compareNames is case-insensitive and locale-independent', () => {
    expect(['priya shah', 'Priya Nair', 'Anita Desai'].toSorted(compareNames)).toEqual(['Anita Desai', 'Priya Nair', 'priya shah']);
  });
});
