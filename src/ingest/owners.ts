// Owner resolution (O-1 … O-8) against a roster. Pure. An ambiguous name is
// never assigned to one of its candidates (BR-04), and names in action text
// never create people (O-6).
import type {
  OccurrenceWarning,
  OwnerResolution,
  OwnerStatus,
  OwnerToken,
  ParsedAction,
  ResolvedToken,
  RosterPerson,
  TokenResolution,
} from './types.js';

/** Everyone who can own items, plus configured aliases (functional-spec §1.7). */
export interface Roster {
  readonly people: readonly RosterPerson[];
  /** Lowercased alias → full name of a roster person. */
  readonly aliases: ReadonlyMap<string, string>;
}

/** Splits a full name into first name (first word) and last name (the rest). */
export function personFromName(fullName: string): RosterPerson {
  const words = fullName.trim().split(/\s+/);
  const [first = '', ...rest] = words;
  return { fullName: words.join(' '), firstName: first, lastName: rest.length > 0 ? rest.join(' ') : null };
}

/**
 * Builds a roster from full names and aliases, de-duplicating names
 * case-insensitively (the first spelling wins). Aliases pointing at unknown
 * names are ignored.
 */
export function buildRoster(fullNames: Iterable<string>, aliases: Iterable<readonly [string, string]> = []): Roster {
  const byKey = new Map<string, RosterPerson>();
  for (const name of fullNames) {
    const person = personFromName(name);
    const key = person.fullName.toLowerCase();
    if (person.fullName !== '' && !byKey.has(key)) byKey.set(key, person);
  }
  const aliasMap = new Map<string, string>();
  for (const [alias, fullName] of aliases) {
    const person = byKey.get(fullName.trim().toLowerCase());
    if (person) aliasMap.set(alias.trim().toLowerCase(), person.fullName);
  }
  return { people: [...byKey.values()], aliases: aliasMap };
}

/** O-7 order: alphabetical by full name (case-insensitive, then exact; locale-independent). */
export function compareNames(a: string, b: string): number {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  if (la !== lb) return la < lb ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

const eq = (a: string | null, b: string) => a !== null && a.toLowerCase() === b.toLowerCase();

interface Lookup {
  readonly resolution: TokenResolution;
  /** True when the match came from the roster rather than this meeting's attendees. */
  readonly fromRoster: boolean;
}

function choose(attendeeMatches: readonly RosterPerson[], rosterMatches: readonly RosterPerson[]): Lookup {
  if (attendeeMatches.length === 1 && attendeeMatches[0]) {
    return { resolution: { resolution: 'resolved', person: attendeeMatches[0] }, fromRoster: false };
  }
  if (attendeeMatches.length >= 2) {
    return { resolution: { resolution: 'ambiguous', candidates: attendeeMatches.map((p) => p.fullName).toSorted(compareNames) }, fromRoster: false };
  }
  if (rosterMatches.length === 1 && rosterMatches[0]) {
    return { resolution: { resolution: 'resolved', person: rosterMatches[0] }, fromRoster: true };
  }
  if (rosterMatches.length >= 2) {
    return { resolution: { resolution: 'ambiguous', candidates: rosterMatches.map((p) => p.fullName).toSorted(compareNames) }, fromRoster: true };
  }
  return { resolution: { resolution: 'unknown' }, fromRoster: true };
}

/**
 * O-3 … O-6 for one token. `attendees` are this meeting's attendee names, or
 * null when the note has no attendee list (functional-spec F-1 passes null:
 * there is no meeting context).
 */
export function lookupName(name: string, roster: Roster, attendees: readonly string[] | null): Lookup {
  const n = name.trim().replace(/\s+/g, ' ');

  // O-3: exact full name or configured alias.
  const exact = roster.people.find((p) => eq(p.fullName, n));
  if (exact) return { resolution: { resolution: 'resolved', person: exact }, fromRoster: false };
  const aliased = roster.aliases.get(n.toLowerCase());
  const aliasPerson = aliased === undefined ? undefined : roster.people.find((p) => p.fullName === aliased);
  if (aliasPerson) return { resolution: { resolution: 'resolved', person: aliasPerson }, fromRoster: false };

  const attending = new Set((attendees ?? []).map((a) => a.trim().replace(/\s+/g, ' ').toLowerCase()));
  const inMeeting = (p: RosterPerson) => attending.has(p.fullName.toLowerCase());

  // O-4: `First L.` → first name + surname initial.
  const initial = /^(\S+)\s+(\p{L})\.?$/u.exec(n);
  if (initial) {
    const [, first = '', letter = ''] = initial;
    const matches = roster.people.filter((p) => eq(p.firstName, first) && p.lastName !== null && eq(p.lastName.charAt(0), letter));
    return choose(matches.filter(inMeeting), matches);
  }

  // O-5: a single word is a first name (or a handle without its `@`).
  if (!/\s/.test(n)) {
    const matches = roster.people.filter((p) => eq(p.firstName, n));
    return choose(matches.filter(inMeeting), matches);
  }

  // O-6: any other multi-word name not in the roster is unknown.
  return { resolution: { resolution: 'unknown' }, fromRoster: true };
}

function resolveToken(token: OwnerToken, roster: Roster, attendees: readonly string[] | null, warnings: OccurrenceWarning[]): ResolvedToken {
  const { resolution, fromRoster } = lookupName(token.name, roster, attendees);
  if (resolution.resolution === 'ambiguous') {
    warnings.push({ code: 'W_OWNER_AMBIGUOUS', raw: token.raw, candidates: resolution.candidates }); // O-7
  } else if (resolution.resolution === 'unknown') {
    warnings.push({ code: 'W_OWNER_UNKNOWN', raw: token.raw });
  } else if (fromRoster) {
    warnings.push({ code: 'W_OWNER_ROSTER', raw: token.raw, fullName: resolution.person.fullName });
  }
  return { ...token, ...resolution };
}

/** O-8: the item's owner status from its owner tokens (collaborators do not count). */
export function aggregateOwnerStatus(owners: readonly ResolvedToken[]): OwnerStatus {
  if (owners.length === 0) return 'unassigned';
  if (owners.some((o) => o.resolution === 'ambiguous')) return 'ambiguous';
  if (owners.some((o) => o.resolution === 'unknown')) return 'unknown';
  return 'resolved';
}

/** O-1 … O-8 for a parsed action in one meeting. */
export function resolveOwners(action: ParsedAction, roster: Roster, attendees: readonly string[] | null): OwnerResolution {
  const warnings: OccurrenceWarning[] = [];
  const owners = action.owners.map((t) => resolveToken(t, roster, attendees, warnings));
  const collaborators = action.collaborators.map((t) => resolveToken(t, roster, attendees, warnings));
  const ownerStatus = aggregateOwnerStatus(owners);
  return {
    ownerStatus,
    unassignedLabel: ownerStatus === 'unassigned' ? action.groupLabel : null,
    owners,
    collaborators,
    warnings,
  };
}
