// De-duplication key (data-model §6, BR-05, decision Q8).
import { describe, expect, it } from 'vitest';
import { dedupKey, normalizeTask } from '../../src/ingest/dedupKey.js';
import { buildRoster, resolveOwners } from '../../src/ingest/owners.js';
import { parseActionText } from '../../src/ingest/parseAction.js';

const roster = buildRoster(
  ['Priya Nair', 'Priya Shah', 'Rahul Mehta', 'Rahul Verma', 'Anita Desai', 'Sam Okafor', 'Karan Joshi', 'Lena Fischer', 'Meera Iyer'],
  [['Priya N.', 'Priya Nair'], ['Priya S.', 'Priya Shah']],
);

/** The key of an action line as it would be stored for a meeting with these attendees. */
function keyOf(text: string, attendees: string[] | null): string {
  const p = parseActionText(text, { aliases: new Set(roster.aliases.keys()) });
  if (!p.ok) throw new Error('empty task');
  const o = resolveOwners(p.action, roster, attendees);
  return dedupKey(o.owners, o.ownerStatus, o.unassignedLabel, p.action.task);
}

const M0901 = ['Priya Nair', 'Rahul Mehta', 'Anita Desai', 'Sam Okafor'];
const M0908 = ['Priya Nair', 'Rahul Mehta', 'Anita Desai', 'Sam Okafor', 'Meera Iyer'];
const M0914 = ['Anita Desai', 'Priya Shah', 'Rahul Verma', 'Lena Fischer'];
const M0917 = ['Karan Joshi', 'Sam Okafor', 'Rahul Verma', 'Priya Shah', 'Priya Nair'];
const M0918 = ['Anita Desai', 'Rahul Mehta', 'Priya Nair', 'Lena Fischer'];
const M0910 = ['Meera Iyer', 'Lena Fischer', 'Priya Nair', 'Karan Joshi'];

describe('data-model §6 examples', () => {
  it('09-01:9 and 09-08:9 merge into one item', () => {
    const a = keyOf('Priya to send the revised quote to Acme by Friday', M0901);
    const b = keyOf('Priya N. to send revised quote to Acme — by Friday', M0908);
    expect(a).toBe('p:priya nair::send revised quote to acme');
    expect(b).toBe(a);
  });

  it('09-14:11 and 09-24:12 merge (due phrase not part of the key)', () => {
    const a = keyOf('Rahul to estimate the SSO work', M0914);
    expect(a).toBe('p:rahul verma::estimate sso work');
    expect(keyOf('Rahul to estimate SSO work by Monday', M0914)).toBe(a);
  });

  it('"share first wireframes" and "share updated wireframes" stay separate (no fuzzy matching)', () => {
    expect(keyOf('Anita to share first wireframes by Thursday', M0901)).not.toBe(keyOf('Anita to share updated wireframes by Thursday', M0908));
  });

  it('an ambiguous owner keys on the raw name', () => {
    expect(keyOf('Priya to sign off the cutover checklist by Monday', M0917)).toBe('r:priya::sign off cutover checklist');
  });

  it('co-owners are sorted and joined with |', () => {
    expect(keyOf('Anita & Rahul to agree on the component API by Wednesday', M0918)).toBe('p:anita desai|p:rahul mehta::agree on component api');
    expect(keyOf('Rahul & Anita to agree on the component API', M0918)).toBe('p:anita desai|p:rahul mehta::agree on component api');
  });

  it('an unassigned item keys on its label', () => {
    expect(keyOf('Someone to update the CRM notes', M0910)).toBe('u:someone::update crm notes');
    // `u:` + empty label + `::` + task part
    expect(keyOf('Book the venue', M0910)).toBe('u:::book venue');
  });

  it('collaborators are not part of the key', () => {
    expect(keyOf('Lena (with Priya) to collect feedback', M0918)).toBe(keyOf('Lena to collect feedback', M0918));
  });

  it('a resolved and an ambiguous owner of the same task give two items (by design)', () => {
    expect(keyOf('Priya to send the slides', M0901)).not.toBe(keyOf('Priya to send the slides', M0917));
  });

  it('an unknown owner keys on the raw name without @ and .', () => {
    expect(keyOf('@bob: fix the build', M0901)).toBe('r:bob::fix build');
    expect(keyOf('Bob K. to fix the build', M0901)).toBe('r:bob k::fix build');
  });
});

describe('normalizeTask', () => {
  it.each([
    ['send the revised quote to Acme', 'send revised quote to acme'],
    ["pull Acme's usage report", 'pull acmes usage report'],
    ['pull Acme’s usage report', 'pull acmes usage report'],
    ['cut cloud costs by 10% — proposal', 'cut cloud costs by 10% proposal'],
    ['An  apple a day: THE plan', 'apple day plan'],
    ['ﬁnish the ﬁle', 'finish file'], // NFKC turns ligatures into letters
    ['set up the go/no-go', 'set up go no go'],
    ['théâtre', 'th tre'],
    ['', ''],
  ])('%j → %j', (task, expected) => {
    expect(normalizeTask(task)).toBe(expected);
  });
});
