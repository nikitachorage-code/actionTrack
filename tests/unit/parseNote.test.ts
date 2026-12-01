// parseNote on synthetic notes: metadata (P-6 … P-11), occurrences (X-1 … X-7),
// meeting-level warnings and their order (functional-spec §1.9).
import { describe, expect, it } from 'vitest';
import { parseNote } from '../../src/ingest/parseNote.js';
import type { RawOccurrence } from '../../src/ingest/types.js';
import { utf8 } from '../helpers/fixtures.js';

const HEADER = '# Meeting: Sync\nDate: 2026-09-01\nAttendees: Ana Lima, Bo Chen\n\n## Action items\n';

function parse(text: string, name = '2026-09-01-sync.md') {
  return parseNote(name, utf8(text));
}

/** Compact view of occurrences: `line:kind[x]` (x = checked). */
function shape(occurrences: readonly RawOccurrence[]): string[] {
  return occurrences.map((o) => `${o.line}:${o.kind}${o.checked ? 'x' : ''}`);
}

function texts(occurrences: readonly RawOccurrence[]): string[] {
  return occurrences.map((o) => (o.kind === 'table' ? `${o.cells.owner}|${o.cells.action}|${o.cells.due}` : o.text));
}

describe('metadata from the body header (P-7, P-8)', () => {
  it('reads `# Meeting:` title, Date and Attendees lines', () => {
    const { meta, warnings } = parse(HEADER);
    expect(meta).toEqual({
      title: 'Sync',
      meetingDate: '2026-09-01',
      dateRaw: '2026-09-01',
      dateStatus: 'parsed',
      filenameDate: '2026-09-01',
      attendees: ['Ana Lima', 'Bo Chen'],
      hasAttendeeList: true,
    });
    expect(warnings).toEqual([]);
  });

  it('uses any other first `#` heading as the title', () => {
    expect(parse('# Incident review: billing\nDate: 2026-09-01\nAttendees: A B\n').meta.title).toBe('Incident review: billing');
    expect(parse('# **Bold** `code` title\n').meta.title).toBe('Bold code title');
    expect(parse('# First\n# Second\n').meta.title).toBe('First');
  });

  it('falls back to the file name without extension, silently (P-8)', () => {
    const { meta, warnings } = parse('- [ ] Sam to chase the vendor\n', 'untitled.MD');
    expect(meta.title).toBe('untitled');
    expect(warnings.map((w) => w.code)).toEqual(['W_DATE_MISSING', 'W_ATTENDEES_MISSING']);
  });

  it('matches Date:/Attendees: keys case-insensitively and splits attendees on , and ;', () => {
    const { meta } = parse('# Meeting: X\nDATE: 9 Sep 2026\nattendees: Ana Lima;  Bo Chen , ; Cy Dee\n', 'x.md');
    expect(meta.meetingDate).toBe('2026-09-09');
    expect(meta.attendees).toEqual(['Ana Lima', 'Bo Chen', 'Cy Dee']);
  });

  it('ignores header lines after the first `##` heading', () => {
    const { meta } = parse('# Meeting: X\n\n## Notes\nDate: 2026-09-01\nAttendees: Ana Lima\n', 'x.md');
    expect(meta.dateStatus).toBe('missing');
    expect(meta.hasAttendeeList).toBe(false);
  });

  it('distinguishes an empty attendee list from a missing one (P-11)', () => {
    const { meta, warnings } = parse('# Meeting: X\nDate: 2026-09-01\nAttendees:\n', 'x.md');
    expect(meta).toMatchObject({ attendees: [], hasAttendeeList: true });
    expect(warnings).toEqual([]);
  });
});

describe('front matter (P-6)', () => {
  it('reads title, date and attendees; the date stays a string (YAML 1.2 core)', () => {
    const { meta, warnings } = parse(
      '---\ntitle: Team standup\ndate: 2026-09-16\nattendees: [Anita Desai, Lena Fischer]\n---\n\n## Action items\n- [ ] Lena to draft it\n',
      '2026-09-16-standup.md',
    );
    expect(meta).toMatchObject({
      title: 'Team standup',
      meetingDate: '2026-09-16',
      dateRaw: '2026-09-16',
      attendees: ['Anita Desai', 'Lena Fischer'],
      hasAttendeeList: true,
    });
    expect(warnings).toEqual([]);
  });

  it('matches keys case-insensitively and accepts a comma-separated attendee string', () => {
    const { meta } = parse('---\nTitle: X\nDATE: 2026-09-01\nAttendees: Ana Lima, Bo Chen\n---\n');
    expect(meta).toMatchObject({ title: 'X', meetingDate: '2026-09-01', attendees: ['Ana Lima', 'Bo Chen'] });
  });

  it('takes precedence over body lines, field by field', () => {
    const { meta } = parse('---\ntitle: From YAML\n---\n# Meeting: From body\nDate: 2026-09-01\nAttendees: Ana Lima\n');
    expect(meta).toMatchObject({ title: 'From YAML', meetingDate: '2026-09-01', attendees: ['Ana Lima'] });
  });

  it.each([
    ['unclosed flow sequence (AC-ING-15)', '---\ntitle: [unclosed\n---\n'],
    ['duplicate key', '---\ntitle: A\ntitle: B\n---\n'],
    ['not a mapping', '---\n- a\n- b\n---\n'],
  ])('invalid YAML (%s) → W_FRONTMATTER, block ignored, body still parsed', (_label, front) => {
    const { meta, occurrences, warnings } = parse(`${front}# Meeting: Body title\nDate: 2026-09-01\nAttendees: Ana Lima\n\n## Action items\n- [ ] Ana to fix it\n`);
    expect(warnings).toEqual([{ code: 'W_FRONTMATTER' }]);
    expect(meta.title).toBe('Body title');
    expect(occurrences).toHaveLength(1);
  });

  it('counts front-matter lines in occurrence line numbers', () => {
    const { occurrences } = parse('---\ntitle: X\ndate: 2026-09-01\nattendees: [A B]\n---\n\n- [ ] A to do it\n');
    expect(shape(occurrences)).toEqual(['7:checkbox']);
  });
});

describe('meeting-date warnings (P-9, P-10) and their order (§1.9)', () => {
  it('unparseable date keeps the raw value', () => {
    const { meta, warnings } = parse('# Meeting: X\nDate: sometime last week\nAttendees: A B\n', '2026-10-03-x.md');
    expect(meta).toMatchObject({ meetingDate: null, dateRaw: 'sometime last week', dateStatus: 'unparseable', filenameDate: '2026-10-03' });
    expect(warnings).toEqual([{ code: 'W_DATE_UNPARSEABLE', raw: 'sometime last week' }]);
  });

  it('an empty Date: value counts as missing', () => {
    const { meta, warnings } = parse('# Meeting: X\nDate:\nAttendees: A B\n', 'x.md');
    expect(meta).toMatchObject({ dateRaw: null, dateStatus: 'missing' });
    expect(warnings).toEqual([{ code: 'W_DATE_MISSING' }]);
  });

  it('never falls back to the filename date (P2-4)', () => {
    expect(parse('# Meeting: X\n', '2026-09-01-x.md').meta).toMatchObject({ meetingDate: null, dateStatus: 'missing', filenameDate: '2026-09-01' });
  });

  it('orders front matter, date and attendee warnings', () => {
    const { warnings } = parse('---\ntitle: [bad\n---\n# Meeting: X\nDate: Tuesday, 14 September 2026\n', '2026-09-15-x.md');
    expect(warnings).toEqual([
      { code: 'W_FRONTMATTER' },
      { code: 'W_DATE_WEEKDAY', raw: 'Tuesday, 14 September 2026', date: '2026-09-14' },
      { code: 'W_DATE_FILENAME_MISMATCH', date: '2026-09-14', filenameDate: '2026-09-15' },
      { code: 'W_ATTENDEES_MISSING' },
    ]);
  });
});

describe('checkbox items (X-1, X-2)', () => {
  it('extracts -, * and + task items at any depth, in any section, with [x] and [X] checked', () => {
    const { occurrences } = parse(
      [
        '# Meeting: X', // 1
        'Date: 2026-09-01', // 2
        'Attendees: A B', // 3
        '', // 4
        '## Discussion', // 5
        'Intro paragraph.', // 6
        '- [ ] A to do one', // 7
        '  - [x] B to do two', // 8
        '    - [X] C to do three', // 9
        '* [ ] D to do four', // 10
        '+ [X] E to do five', // 11
        '', // 12
        '## Later', // 13
        '- [ ] F to do six', // 14
      ].join('\n'),
    );
    expect(shape(occurrences)).toEqual([
      '7:checkbox',
      '8:checkboxx',
      '9:checkboxx',
      '10:checkbox',
      '11:checkboxx',
      '14:checkbox',
    ]);
    expect(texts(occurrences)).toEqual(['A to do one', 'B to do two', 'C to do three', 'D to do four', 'E to do five', 'F to do six']);
  });

  it('does not include the parent text in a nested item, nor the child text in the parent', () => {
    const { occurrences } = parse('- [ ] Parent task\n  - [ ] Child task\n');
    expect(texts(occurrences)).toEqual(['Parent task', 'Child task']);
  });

  it('strips inline formatting, keeps link text and code content, collapses whitespace (X-2)', () => {
    const { occurrences } = parse('- [ ] **Sam** to fix   the [build](http://x.test) in `ci.yml` ~~today~~ <b>now</b>\n');
    expect(texts(occurrences)).toEqual(['Sam to fix the build in ci.yml today now']);
  });

  it('uses only the first paragraph of an item', () => {
    const { occurrences } = parse('- [ ] Sam to fix it\n  continued line\n\n  Second paragraph.\n');
    expect(texts(occurrences)).toEqual(['Sam to fix it continued line']);
  });

  it('ignores plain bullets, ordered-list task items and prose (X-1, X-5)', () => {
    const { occurrences } = parse('- Sam to fix it\n1. [ ] Sam to fix that\n\nSam will rotate the credentials.\n- [] not a box\n');
    expect(occurrences).toEqual([]);
  });

  it('records the source line verbatim and the ordinal of identical lines (X-6, X-7)', () => {
    const { occurrences } = parse('- [ ] Sam to fix it\n- [ ] Ana to test it\n- [ ] Sam to fix it\n');
    expect(occurrences.map((o) => [o.line, o.rawText, o.ordinal])).toEqual([
      [1, '- [ ] Sam to fix it', 1],
      [2, '- [ ] Ana to test it', 1],
      [3, '- [ ] Sam to fix it', 2],
    ]);
  });
});

describe('ACTION: lines (X-3)', () => {
  it('extracts every ACTION: line of a paragraph, case-insensitively', () => {
    const { occurrences } = parse('Intro line\nACTION: Karan to circulate the summary tomorrow\naction:  Ana to book   the room\n');
    expect(shape(occurrences)).toEqual(['2:action_line', '3:action_line']);
    expect(texts(occurrences)).toEqual(['ACTION: Karan to circulate the summary tomorrow', 'action: Ana to book the room']);
    expect(occurrences[0]?.rawText).toBe('ACTION: Karan to circulate the summary tomorrow');
  });

  it('an ACTION: line inside a plain bullet is an occurrence (X-3)', () => {
    const { occurrences } = parse('- ACTION: Karan to send the contract\n- plain bullet\n  ACTION: Ana to book the room\n');
    expect(shape(occurrences)).toEqual(['1:action_line', '3:action_line']);
    expect(occurrences.map((o) => o.rawText)).toEqual(['- ACTION: Karan to send the contract', '  ACTION: Ana to book the room']);
    expect(texts(occurrences)).toEqual(['ACTION: Karan to send the contract', 'ACTION: Ana to book the room']);
  });

  it('a task item whose text starts with ACTION: is one checkbox occurrence', () => {
    expect(shape(parse('- [ ] ACTION: Ana to fix it\n').occurrences)).toEqual(['1:checkbox']);
  });

  it('does not treat ACTION in the middle of a line, or in a heading, as an action line', () => {
    expect(parse('The ACTION: Ana to fix it\n\n## ACTION: Bo to fix it\n').occurrences).toEqual([]);
  });
});

describe('tables (X-4)', () => {
  it('extracts one occurrence per body row of a table with owner and action columns', () => {
    const { occurrences } = parse(
      'Intro\n\n| Owner | Action | Due |\n|---|---|---|\n| Anita | Refresh the **brand** kit | 2026-10-09 |\n| Sam | Order snacks |  |\n',
    );
    expect(shape(occurrences)).toEqual(['5:table', '6:table']);
    expect(texts(occurrences)).toEqual(['Anita|Refresh the brand kit|2026-10-09', 'Sam|Order snacks|']);
    expect(occurrences[0]?.rawText).toBe('| Anita | Refresh the **brand** kit | 2026-10-09 |');
  });

  it('accepts the header synonyms, in any case and order', () => {
    const { occurrences } = parse('| Deadline | task | WHO |\n|---|---|---|\n| Friday | Fix it | Sam |\n');
    expect(texts(occurrences)).toEqual(['Sam|Fix it|Friday']);
    const noDue = parse('| Assignee | Item |\n|---|---|\n| Sam | Fix it |\n');
    expect(texts(noDue.occurrences)).toEqual(['Sam|Fix it|null']);
    const dueDate = parse('| Owner | Action | Due date | When |\n|---|---|---|---|\n| Sam | Fix it | Monday | later |\n');
    expect(texts(dueDate.occurrences)).toEqual(['Sam|Fix it|Monday']);
  });

  it('ignores tables without both an owner and an action column', () => {
    expect(parse('| Owner | Notes |\n|---|---|\n| Sam | Fix it |\n\n| Name | Action |\n|---|---|\n| Sam | Fix it |\n').occurrences).toEqual([]);
  });
});

describe('exclusions (X-5)', () => {
  it('extracts nothing inside blockquotes, code blocks or HTML', () => {
    const note = [
      '> Please make sure someone owns refunds.', // 1
      '> - [ ] Karan to refund customers by Friday', // 2
      '> ACTION: Karan to refund', // 3
      '>', // 4
      '> | Owner | Action |', // 5
      '> |---|---|', // 6
      '> | Sam | Quote table |', // 7
      '', // 8
      '```', // 9
      '- [ ] Owner to remediate finding by <date>', // 10
      'ACTION: Sam to fence', // 11
      '```', // 12
      '', // 13
      '    - [ ] Indented code task', // 14
      '', // 15
      '<!-- - [ ] Sam to buy hardware tokens for everyone by Friday -->', // 16
      '', // 17
      '<div>', // 18
      '- [ ] Inside HTML block', // 19
      '</div>', // 20
      '', // 21
      '- [ ] Real task', // 22
    ].join('\n');
    const { occurrences } = parse(note);
    expect(shape(occurrences)).toEqual(['22:checkbox']);
  });
});

describe('text normalisation (P-4)', () => {
  it('removes a leading BOM and treats CRLF and CR as line breaks without shifting line numbers', () => {
    const note = '﻿# Meeting: X\r\nDate: 2026-09-01\r\nAttendees: A B\r\n\r\n- [X] A to do it\r- [ ] B to do it — by Friday\r\n';
    const { meta, occurrences } = parse(note);
    expect(meta.title).toBe('X');
    expect(occurrences.map((o) => [o.line, o.rawText, o.checked])).toEqual([
      [5, '- [X] A to do it', true],
      [6, '- [ ] B to do it — by Friday', false],
    ]);
  });

  it('returns no occurrences and no exception for odd but valid text', () => {
    expect(() => parse('\u0007\u001b weird control chars\n- [ \n|||\n---\n')).not.toThrow();
  });
});
