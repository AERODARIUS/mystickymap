/**
 * Centralized, scalable filter selection model and explicit selection limits.
 *
 * Limits apply strictly to the explicitly stored values in `include` and `exclude` modes,
 * never to the total number of available or matching facets in `all` mode.
 */

export const MAX_GROUP_SELECTIONS = 10;
export const MAX_EMOJI_SELECTIONS = 20;
export const MAX_AUTHOR_SELECTIONS = 10;
export const MAX_SEARCH_TERM_CODE_POINTS = 100;

export type SelectionMode = 'all' | 'none' | 'include' | 'exclude';

export type SelectionState<T extends string = string> =
  | { mode: 'all' }
  | { mode: 'none' }
  | { mode: 'include'; values: T[] }
  | { mode: 'exclude'; values: T[] };

/**
 * Defines what happens when all included items are deselected or Clear All is invoked.
 * - `'none'`: Empty selection matches zero items (e.g., Groups where "None" is distinct from "All").
 * - `'all'`: Empty selection returns to unrestricted search (e.g., Emojis and Authors).
 */
export type SelectionEmptyBehavior = 'none' | 'all';

export interface SelectionTransitionResult<T extends string = string> {
  state: SelectionState<T>;
  changed: boolean;
  limitReached: boolean;
  limit?: number;
  limitMode?: 'include' | 'exclude';
}

export interface SelectionTransitionOptions {
  limit: number;
  emptyBehavior: SelectionEmptyBehavior;
  /**
   * Whether `mode: 'all'` renders individual items as checked so clicking one deselects it
   * into `exclude` mode (true for Groups; false for default unrestricted Emojis/Authors).
   */
  allMeansChecked?: boolean;
}

/**
 * Counts Unicode code points (not UTF-16 code units) in a string.
 */
export function countUnicodeCodePoints(value: string): number {
  if (!value) return 0;
  return Array.from(value).length;
}

/**
 * Slices a string to at most `maxCodePoints` Unicode code points without splitting surrogate pairs.
 */
export function sliceUnicodeCodePoints(value: string, maxCodePoints: number): string {
  if (!value || maxCodePoints <= 0) return '';
  const codePoints = Array.from(value);
  if (codePoints.length <= maxCodePoints) return value;
  return codePoints.slice(0, maxCodePoints).join('');
}

export function dedupeSelectionValues<T extends string>(values: ReadonlyArray<T>): T[] {
  const seen = new Set<T>();
  const out: T[] = [];
  for (const v of values) {
    if (!seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}

export function normalizeSelectionState<T extends string>(
  state: SelectionState<T>,
  emptyBehavior: SelectionEmptyBehavior = 'none'
): SelectionState<T> {
  if (state.mode === 'all' || state.mode === 'none') {
    return { mode: state.mode };
  }
  const values = dedupeSelectionValues(state.values);
  if (state.mode === 'exclude') {
    return values.length === 0 ? { mode: 'all' } : { mode: 'exclude', values };
  }
  if (values.length === 0) {
    return emptyBehavior === 'none' ? { mode: 'none' } : { mode: 'all' };
  }
  return { mode: 'include', values };
}

export function isValueSelected<T extends string>(
  state: SelectionState<T>,
  value: T,
  valueSet?: ReadonlySet<T>
): boolean {
  if (state.mode === 'all') return true;
  if (state.mode === 'none') return false;
  const has = valueSet ? valueSet.has(value) : state.values.includes(value);
  return state.mode === 'include' ? has : !has;
}

export function getSelectionExplicitCount<T extends string>(state: SelectionState<T>): number {
  if (state.mode === 'include' || state.mode === 'exclude') {
    return state.values.length;
  }
  return 0;
}

export function isSelectionWithinLimit<T extends string>(
  state: SelectionState<T>,
  limit: number
): boolean {
  return getSelectionExplicitCount(state) <= limit;
}

/**
 * Transitions a SelectionState when the user explicitly selects `value`.
 */
export function selectSelectionValue<T extends string>(
  state: SelectionState<T>,
  value: T,
  limit: number
): SelectionTransitionResult<T> {
  if (state.mode === 'all') {
    return { state, changed: false, limitReached: false };
  }

  if (state.mode === 'none') {
    if (limit < 1) {
      return { state, changed: false, limitReached: true, limit, limitMode: 'include' };
    }
    return {
      state: { mode: 'include', values: [value] },
      changed: true,
      limitReached: false,
    };
  }

  if (state.mode === 'include') {
    if (state.values.includes(value)) {
      return { state, changed: false, limitReached: false };
    }
    if (state.values.length >= limit) {
      return {
        state,
        changed: false,
        limitReached: true,
        limit,
        limitMode: 'include',
      };
    }
    return {
      state: { mode: 'include', values: [...state.values, value] },
      changed: true,
      limitReached: false,
    };
  }

  // state.mode === 'exclude'
  if (!state.values.includes(value)) {
    return { state, changed: false, limitReached: false };
  }
  const remaining = state.values.filter((v) => v !== value);
  return {
    state: remaining.length === 0 ? { mode: 'all' } : { mode: 'exclude', values: remaining },
    changed: true,
    limitReached: false,
  };
}

/**
 * Transitions a SelectionState when the user explicitly deselects `value`.
 */
export function deselectSelectionValue<T extends string>(
  state: SelectionState<T>,
  value: T,
  options: Pick<SelectionTransitionOptions, 'limit' | 'emptyBehavior'>
): SelectionTransitionResult<T> {
  const { limit, emptyBehavior } = options;

  if (state.mode === 'none') {
    return { state, changed: false, limitReached: false };
  }

  if (state.mode === 'all') {
    if (limit < 1) {
      return { state, changed: false, limitReached: true, limit, limitMode: 'exclude' };
    }
    return {
      state: { mode: 'exclude', values: [value] },
      changed: true,
      limitReached: false,
    };
  }

  if (state.mode === 'exclude') {
    if (state.values.includes(value)) {
      return { state, changed: false, limitReached: false };
    }
    if (state.values.length >= limit) {
      return {
        state,
        changed: false,
        limitReached: true,
        limit,
        limitMode: 'exclude',
      };
    }
    return {
      state: { mode: 'exclude', values: [...state.values, value] },
      changed: true,
      limitReached: false,
    };
  }

  // state.mode === 'include'
  if (!state.values.includes(value)) {
    return { state, changed: false, limitReached: false };
  }
  const remaining = state.values.filter((v) => v !== value);
  if (remaining.length === 0) {
    return {
      state: emptyBehavior === 'none' ? { mode: 'none' } : { mode: 'all' },
      changed: true,
      limitReached: false,
    };
  }
  return {
    state: { mode: 'include', values: remaining },
    changed: true,
    limitReached: false,
  };
}

/**
 * Toggles `value` in a SelectionState respecting `allMeansChecked` and selection limits.
 */
export function toggleSelectionValue<T extends string>(
  state: SelectionState<T>,
  value: T,
  options: SelectionTransitionOptions
): SelectionTransitionResult<T> {
  const { limit, emptyBehavior, allMeansChecked = true } = options;

  if (state.mode === 'all' && !allMeansChecked) {
    if (limit < 1) {
      return { state, changed: false, limitReached: true, limit, limitMode: 'include' };
    }
    return {
      state: { mode: 'include', values: [value] },
      changed: true,
      limitReached: false,
    };
  }

  if (isValueSelected(state, value)) {
    return deselectSelectionValue(state, value, { limit, emptyBehavior });
  }
  return selectSelectionValue(state, value, limit);
}

export function selectAllSelection<T extends string>(): SelectionState<T> {
  return { mode: 'all' };
}

export function clearAllSelection<T extends string>(
  emptyBehavior: SelectionEmptyBehavior
): SelectionState<T> {
  return emptyBehavior === 'none' ? { mode: 'none' } : { mode: 'all' };
}

/**
 * Trims an overflowing include/exclude selection to the given limit without altering mode.
 */
export function trimSelectionToLimit<T extends string>(
  state: SelectionState<T>,
  limit: number
): SelectionState<T> {
  if (state.mode === 'include' || state.mode === 'exclude') {
    if (state.values.length <= limit) return state;
    return {
      mode: state.mode,
      values: state.values.slice(0, Math.max(0, limit)),
    };
  }
  return state;
}

export function areSelectionStatesEqual<T extends string>(
  a: SelectionState<T>,
  b: SelectionState<T>
): boolean {
  if (a.mode !== b.mode) return false;
  if (a.mode === 'all' || a.mode === 'none') return true;
  if (b.mode === 'all' || b.mode === 'none') return false;
  if (a.values.length !== b.values.length) return false;
  const bSet = new Set(b.values);
  return a.values.every((v) => bSet.has(v));
}
