/**
 * Puzzle categories: stable ids (stored in src/data/games.json as `category`) and display
 * labels, in display order. Ids are permanent; relabel or reorder freely, but never rename or
 * reuse an id.
 *
 * A puzzle's category is its answer's primary meaning as the clues use it ("Bass" with fish
 * clues is an animal). Categories are metadata only: they never affect temperatures.
 */
export const PUZZLE_CATEGORIES = {
  animals: 'Animals',
  nature: 'Nature',
  'food-drink': 'Food & Drink',
  home: 'Home & Kitchen',
  places: 'Places',
  'tools-objects': 'Everyday Objects',
  'arts-hobbies': 'Arts & Hobbies',
  'science-tech': 'Science & Tech',
  materials: 'Materials',
  'body-health': 'Body & Health',
  transportation: 'Transportation',
  clothing: 'Clothing',
} as const satisfies Record<string, string>

export type PuzzleCategory = keyof typeof PUZZLE_CATEGORIES

export const PUZZLE_CATEGORY_IDS = Object.keys(PUZZLE_CATEGORIES) as PuzzleCategory[]

export function isPuzzleCategory(value: unknown): value is PuzzleCategory {
  return typeof value === 'string' && Object.hasOwn(PUZZLE_CATEGORIES, value)
}
