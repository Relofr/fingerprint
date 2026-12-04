// Family-friendly content checks (pure; unit-tested in __tests__). Pinpoint is a family word
// game: clues and answers must not be sexual, crude, offensive, graphically violent, or about
// drugs, alcohol, or tobacco. Matching goes beyond exact blocked words: word prefixes catch
// inflections ("stimulating", "breasts", "intoxicated") and phrases catch innocent-looking
// words in an unsuitable combination ("making love", "picking up girls").

/** Whole words (or the word plus "s"/"es") that make a clue unsuitable. Short or ambiguous words go here, not in prefixes. */
const WORDS = new Set([
  "sex", "ass", "butt", "pee", "poo", "poop", "crap", "damn", "hell", "bra", "gun", "die", "kill", "nude", "rape", "drug",
  "beer", "wine", "rum", "booze", "drunk", "bong", "nazi", "tit", "bum", "piss",
]);

/** Word prefixes that make a clue unsuitable ("vagin" catches vagina, vaginal). */
const PREFIXES = [
  "sexual", "sexy", "porn", "naked", "vagin", "penis", "breast", "boob", "nipple", "genital", "orgasm", "erotic", "masturbat", "condom",
  "intercourse", "horny", "fetish", "stripper", "prostitut", "whore", "slut", "molest", "seduc", "girlfriend", "boyfriend",
  "urinat", "urine", "feces", "faeces", "fart", "shit", "fuck", "bitch", "bastard", "murder", "killing", "stabb", "suicid", "death",
  "blood", "corpse", "tortur", "terror", "bomb", "explosiv", "weapon", "rifle", "pistol", "bullet", "cocaine", "heroin", "marijuana",
  "alcohol", "liquor", "vodka", "whiske", "whisky", "bourbon", "tequila", "intoxicat", "cigarette", "cigar", "tobacco", "hillbill", "redneck",
  "retard", "midget", "racis", "strangl", "behead",
];

/** Phrases (whole words, in order) that are unsuitable even though each word is innocent. */
const PHRASES = [
  "making love", "make love", "makes love", "pick up girls", "picking up girls", "picks up girls", "pick up women", "picking up women",
  "if female", "if male", "get laid", "one night stand", "impress a date", "getting high", "get high", "smoke pot",
];

/** Lowercase words of a text (letters and apostrophes only). */
function words(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z' ]/g, " ").split(/\s+/).filter(Boolean);
}

const isBlockedWord = (word: string) => WORDS.has(word) || WORDS.has(word.replace(/e?s$/, ""));

/** Why a clue (or label) is unsuitable for a family game, or null when it is fine. */
export function unsuitableReason(text: string): string | null {
  const list = words(text);
  const blocked = list.find(isBlockedWord);
  if (blocked) return `blocked word "${blocked}"`;
  const prefixed = list.find((word) => PREFIXES.some((prefix) => word.startsWith(prefix)));
  if (prefixed) return `blocked word "${prefixed}"`;
  const joined = ` ${list.join(" ")} `;
  const phrase = PHRASES.find((p) => joined.includes(` ${p} `));
  return phrase ? `blocked phrase "${phrase}"` : null;
}

/**
 * Whether an answer is unsuitable: the clue rules above, plus answer roots from config
 * (weapons, drugs, alcohol, tobacco). Roots of five or more letters also match as prefixes
 * ("whisk" -> whiskey); shorter ones match the whole word or its plural only ("bra", not "bracelet").
 */
export function isUnsuitableAnswer(answer: string, roots: readonly string[]): boolean {
  if (unsuitableReason(answer) !== null) return true;
  const word = answer.toLowerCase();
  return roots.some((root) => word === root || word === `${root}s` || word === `${root}es` || (root.length >= 5 && word.startsWith(root)));
}
