// Settings for the ConceptNet pipeline. Validation and generation read only the extracted
// cache, so changing anything here never requires downloading the dataset again.

/** ConceptNet release the cache was extracted from (recorded in clue provenance). */
export const DATASET_VERSION = "ConceptNet 5.7.0";

/**
 * ConceptNet sources allowed as clue edges (all in the extracted cache). Clues use only the
 * four descriptive relationships (lib/text.ts CLUE_RELATIONS), which only Open Mind Common
 * Sense (crowd-sourced, CC BY 4.0) provides. No other source supplies them, so no other
 * source contributes clues.
 */
export const CLUE_SOURCES: readonly { dataset: string; license: string; relations: readonly string[] }[] = [
  { dataset: "/d/conceptnet/4/en", license: "cc:by/4.0", relations: ["HasA", "HasProperty", "CapableOf", "UsedFor"] },
];

/** IsA targets that mark a proper noun or brand ("apple IsA computer brand"): such answers are skipped. */
export const PROPER_NOUN_CATEGORIES = ["brand", "company", "city", "country", "state", "person", "name", "band", "movie", "team", "manufacturer", "corporation", "continent", "province", "capital"];

export const SETTINGS = {
  /** A known term for compound splitting (leakage): at least this many crowd-sourced mentions. */
  termMinFamiliarity: 5,
  /**
   * Clue labels shared by more than this many concepts (same relation) are generic
   * associations ("fun", "dark"): ranked after every other clue, never rejected. One bar for
   * every relationship: no relationship type is favoured. Explicit filler labels
   * (GENERIC_LABELS) are still rejected.
   */
  genericMaxFanIn: 40,
  /** A word starting at least this many crowd-sourced CapableOf phrases counts as a verb. */
  verbMinCount: 3,
  /** First clue: preferably shared by this many concepts (moderately distinctive; a ranking preference). */
  openerMinFanIn: 2,
  openerMaxFanIn: 15,
  /**
   * Distinct contributors (including votes) on the exact answer + relationship + clue that
   * make a clue "confirmed". Used only to rank candidates, never to reject them.
   */
  confirmMinContributors: 2,
  /** Puzzles per preview batch (complete or not); generation stops once reached. */
  target: 1000,
  /** IsA levels followed below each seed category during discovery. */
  discoveryMaxDepth: 6,
  /** A word capitalized mid-sentence in at least this share of crowd-sourced sentences is a proper noun. */
  properNounShare: 0.5,
  /** Answer is an action: verb-tagged uses outnumber noun-tagged uses by more than this factor (and no strong concrete noun sense). */
  verbShare: 1.5,
  /**
   * Crowd consensus: an answer is classified abstract, a person, or a proper noun by
   * crowd-sourced category statements only when at least crowdMinStatements of them, and at
   * least this share of all its category statements, agree. Weaker evidence is a ranking penalty.
   */
  crowdConsensusShare: 0.5,
  crowdMinStatements: 2,
  /**
   * Physical evidence: share of an answer's crowd-sourced statements that place it somewhere,
   * give its material, or its parts (AtLocation, MadeOf, PartOf, LocatedNear, HasA). With at
   * least physicalMinStatements statements, an answer below this share is not a concrete thing
   * ("luck", "fun", "sleep").
   */
  physicalMinShare: 0.03,
  physicalMinStatements: 5,
} as const;

/**
 * WordNet sense labels (lexicographer files, in ConceptNet node URIs) that are not concrete
 * things: acts and actions, attributes and personality traits, feelings and emotions, ideas,
 * communication, states, events, motives, processes, relations, times, quantities, groups.
 * Domain labels (computer_science, military, ...) are neutral.
 */
export const ABSTRACT_SENSES = ["act", "attribute", "feeling", "cognition", "communication", "state", "event", "motive", "process", "relation", "time", "quantity", "group"];

/** Crowd-sourced category heads that mark an abstract answer ("kindness IsA virtue", "fun IsA feeling"). */
export const ABSTRACT_ISA_HEADS = ["emotion", "feeling", "virtue", "vice", "sin", "trait", "quality", "characteristic", "attribute", "idea", "concept", "notion", "activity", "action", "act", "hobby", "pastime", "sport", "state", "condition", "mood", "sensation", "behavior", "behaviour", "value", "skill", "process", "event", "theory", "belief", "habit", "verb", "adjective", "adverb", "word"];

/**
 * Words that make a crowd-sourced IsA phrase something other than a category: comparisons,
 * prepositions, and clause words ("horse IsA bigger than person", "dog IsA growling at man",
 * "water IsA common name for h2o"). Such statements are not category evidence.
 */
export const NON_CATEGORY_WORDS = ["than", "like", "as", "for", "of", "at", "in", "on", "with", "to", "from", "by", "about", "when", "where", "what", "who", "which", "that", "if", "because", "not", "no", "more", "less", "most", "least"];

/** Grammatical fragments: never answers, even when a sense label is attached. */
export const FRAGMENT_WORDS = new Set(["the", "and", "but", "for", "nor", "yet", "you", "your", "yours", "him", "his", "her", "hers", "she", "its", "our", "ours", "they", "them", "their", "theirs", "this", "that", "these", "those", "who", "whom", "whose", "which", "what", "when", "where", "why", "how", "not", "all", "any", "some", "each", "every", "few", "many", "much", "more", "most", "other", "such", "than", "too", "very", "can", "will", "just", "there", "here", "into", "onto", "from", "with", "about", "over", "under", "off", "out", "upon", "via"]);

/** A broad kind of thing (an answer's main meaning, used for categories and sibling checks). */
export type Kind = "living" | "body" | "artifact" | "material" | "natural" | "shape" | "mythical";

/** Kinds that are different meanings of one word ("bat": living vs artifact; "chest": body vs artifact). */
export const CONFLICTING_KINDS: readonly (readonly [Kind, Kind])[] = [
  ["living", "artifact"], ["body", "artifact"], ["shape", "artifact"], ["material", "artifact"], ["natural", "artifact"],
  ["body", "living"], ["mythical", "artifact"],
];

/** WordNet sense labels (in ConceptNet node URIs) of each kind. Others (person, act, ...) are not concrete. */
export const SENSE_KINDS: Readonly<Record<string, Kind>> = {
  animal: "living", plant: "living", food: "living", body: "body", artifact: "artifact", substance: "material",
  object: "natural", location: "natural", phenomenon: "natural", shape: "shape",
};

/**
 * Discovery seeds: category label -> kind and the ConceptNet terms that head it. Answers are
 * found by following IsA edges downward from these terms (any source, any depth up to
 * SETTINGS.discoveryMaxDepth); intermediate terms become subcategories automatically. Seeds
 * are not a whitelist: concrete, familiar nouns outside them are allowed too.
 */
export const SEED_CATEGORIES: Readonly<Record<string, { kind: Kind; terms: readonly string[] }>> = {
  animals: { kind: "living", terms: ["animal", "pet", "farm animal", "wild animal"] },
  mammals: { kind: "living", terms: ["mammal", "rodent", "primate"] },
  birds: { kind: "living", terms: ["bird", "bird of prey", "songbird", "waterfowl"] },
  reptiles: { kind: "living", terms: ["reptile", "snake", "lizard"] },
  amphibians: { kind: "living", terms: ["amphibian"] },
  fish: { kind: "living", terms: ["fish"] },
  insects: { kind: "living", terms: ["insect", "bug"] },
  arachnids: { kind: "living", terms: ["arachnid", "spider"] },
  crustaceans: { kind: "living", terms: ["crustacean"] },
  mollusks: { kind: "living", terms: ["mollusk", "mollusc"] },
  "marine animals": { kind: "living", terms: ["marine animal", "sea creature", "sea animal"] },
  plants: { kind: "living", terms: ["plant", "vascular plant", "houseplant"] },
  trees: { kind: "living", terms: ["tree"] },
  flowers: { kind: "living", terms: ["flower"] },
  shrubs: { kind: "living", terms: ["shrub", "bush"] },
  grasses: { kind: "living", terms: ["grass"] },
  ferns: { kind: "living", terms: ["fern"] },
  succulents: { kind: "living", terms: ["succulent", "cactus"] },
  herbs: { kind: "living", terms: ["herb"] },
  fungi: { kind: "living", terms: ["fungus", "mushroom"] },
  fruits: { kind: "living", terms: ["fruit", "edible fruit", "berry"] },
  vegetables: { kind: "living", terms: ["vegetable"] },
  foods: { kind: "living", terms: ["food", "dish", "meal", "snack", "dessert", "baked goods", "bread", "sweet"] },
  ingredients: { kind: "living", terms: ["ingredient", "foodstuff"] },
  spices: { kind: "living", terms: ["spice", "condiment", "seasoning"] },
  beverages: { kind: "living", terms: ["beverage", "drink"] },
  anatomy: { kind: "body", terms: ["body part", "organ", "bone", "muscle", "external body part"] },
  geography: { kind: "natural", terms: ["landform", "land", "geological formation", "region"] },
  "bodies of water": { kind: "natural", terms: ["body of water", "stream", "water"] },
  weather: { kind: "natural", terms: ["weather", "precipitation", "storm", "wind", "atmospheric phenomenon"] },
  astronomy: { kind: "natural", terms: ["celestial body", "heavenly body", "star", "planet"] },
  geology: { kind: "natural", terms: ["rock", "stone"] },
  minerals: { kind: "material", terms: ["mineral"] },
  gemstones: { kind: "material", terms: ["gem", "gemstone", "jewel", "precious stone"] },
  materials: { kind: "material", terms: ["material", "building material", "metal"] },
  furniture: { kind: "artifact", terms: ["furniture", "piece of furniture", "seat", "furnishing"] },
  "household objects": { kind: "artifact", terms: ["household item", "household appliance", "home appliance", "appliance", "housewares"] },
  kitchenware: { kind: "artifact", terms: ["kitchen utensil", "utensil", "cookware", "kitchenware", "tableware", "cutlery", "crockery", "kitchen appliance"] },
  "bathroom objects": { kind: "artifact", terms: ["bathroom fixture", "plumbing fixture"] },
  "cleaning supplies": { kind: "artifact", terms: ["cleaning implement", "cleaning equipment", "cleansing agent"] },
  clothing: { kind: "artifact", terms: ["clothing", "garment", "clothes", "footwear", "shoe", "headdress", "hat"] },
  accessories: { kind: "artifact", terms: ["accessory", "jewelry", "jewellery", "bag"] },
  "hand tools": { kind: "artifact", terms: ["hand tool", "tool", "implement"] },
  "power tools": { kind: "artifact", terms: ["power tool"] },
  hardware: { kind: "artifact", terms: ["hardware", "fastener"] },
  construction: { kind: "artifact", terms: ["construction equipment", "building material"] },
  architecture: { kind: "artifact", terms: ["architectural element", "structure"] },
  buildings: { kind: "artifact", terms: ["building", "house", "dwelling", "edifice"] },
  infrastructure: { kind: "artifact", terms: ["infrastructure", "road", "way"] },
  transportation: { kind: "artifact", terms: ["vehicle", "conveyance", "boat", "ship", "aircraft", "car"] },
  "vehicle components": { kind: "artifact", terms: ["car part", "vehicle part", "auto part"] },
  electronics: { kind: "artifact", terms: ["electronic device", "electronic equipment", "gadget", "computer"] },
  "electrical components": { kind: "artifact", terms: ["electrical device", "electrical component"] },
  "office supplies": { kind: "artifact", terms: ["office supply", "stationery"] },
  "school supplies": { kind: "artifact", terms: ["school supply", "writing implement"] },
  "art supplies": { kind: "artifact", terms: ["art supply", "drawing implement", "paint"] },
  crafts: { kind: "artifact", terms: ["craft", "handicraft"] },
  "musical instruments": { kind: "artifact", terms: ["musical instrument", "string instrument", "wind instrument", "percussion instrument", "keyboard instrument"] },
  "music equipment": { kind: "artifact", terms: ["audio equipment", "sound system"] },
  photography: { kind: "artifact", terms: ["camera", "photographic equipment"] },
  "sports equipment": { kind: "artifact", terms: ["sports equipment", "ball", "game equipment"] },
  "exercise equipment": { kind: "artifact", terms: ["exercise device", "exercise equipment"] },
  "outdoor equipment": { kind: "artifact", terms: ["camping equipment", "outdoor equipment"] },
  gardening: { kind: "artifact", terms: ["garden tool", "gardening tool"] },
  agriculture: { kind: "artifact", terms: ["farm equipment", "farm machine", "farm tool"] },
  "medical equipment": { kind: "artifact", terms: ["medical instrument", "medical device", "medical equipment"] },
  "safety equipment": { kind: "artifact", terms: ["safety equipment", "protective garment", "protective covering"] },
  "scientific equipment": { kind: "artifact", terms: ["scientific instrument", "laboratory equipment", "measuring instrument"] },
  toys: { kind: "artifact", terms: ["toy", "plaything"] },
  games: { kind: "artifact", terms: ["board game", "game piece"] },
  containers: { kind: "artifact", terms: ["container", "vessel", "box", "receptacle"] },
  packaging: { kind: "artifact", terms: ["packaging", "wrapping", "package"] },
  lighting: { kind: "artifact", terms: ["light source", "lamp", "source of illumination", "lighting fixture"] },
  "heating and cooling": { kind: "artifact", terms: ["heater", "heating system", "cooling system", "air conditioner"] },
  plumbing: { kind: "artifact", terms: ["plumbing fixture", "pipe"] },
  machinery: { kind: "artifact", terms: ["machine", "machinery", "mechanism", "device"] },
  "marine equipment": { kind: "artifact", terms: ["nautical equipment", "boat part"] },
  "aviation equipment": { kind: "artifact", terms: ["aircraft part"] },
  "holiday objects": { kind: "artifact", terms: ["christmas decoration", "holiday decoration"] },
  "historical objects": { kind: "artifact", terms: ["antique", "relic"] },
  "mythical creatures": { kind: "mythical", terms: ["mythical creature", "mythical being", "legendary creature", "imaginary being", "mythical monster", "monster"] },
  landmarks: { kind: "artifact", terms: ["landmark", "monument", "memorial"] },
  "public spaces": { kind: "artifact", terms: ["public space", "public building", "park"] },
  "commercial places": { kind: "artifact", terms: ["shop", "store", "mercantile establishment", "restaurant", "establishment"] },
  "natural formations": { kind: "natural", terms: ["natural formation", "natural elevation", "natural depression"] },
  "animal structures": { kind: "natural", terms: ["nest", "animal dwelling"] },
  "animal anatomy": { kind: "body", terms: ["animal part", "body covering", "feather"] },
  "plant anatomy": { kind: "living", terms: ["plant part", "plant organ", "flower part"] },
  shapes: { kind: "shape", terms: ["shape", "plane figure", "solid figure", "geometric figure", "polygon"] },
  patterns: { kind: "artifact", terms: ["pattern", "design"] },
  "waste and recycling": { kind: "artifact", terms: ["waste", "trash", "garbage", "rubbish"] },
  "personal care": { kind: "artifact", terms: ["toiletry", "cosmetic", "grooming aid"] },
  "travel accessories": { kind: "artifact", terms: ["luggage", "baggage", "case"] },
  mail: { kind: "artifact", terms: ["mail", "postal matter"] },
  communication: { kind: "artifact", terms: ["communication device", "telephone"] },
  currency: { kind: "artifact", terms: ["currency", "coin", "money", "paper money"] },
  textiles: { kind: "material", terms: ["textile", "fabric", "cloth", "fiber", "fibre"] },
  "decorative objects": { kind: "artifact", terms: ["decoration", "ornament", "adornment"] },
  "entertainment objects": { kind: "artifact", terms: ["entertainment device", "game"] },
  "natural substances": { kind: "material", terms: ["substance", "natural substance", "chemical element", "element"] },
  "physical phenomena": { kind: "natural", terms: ["natural phenomenon", "physical phenomenon", "phenomenon"] },
};

/**
 * Answers never offered in a family word game: weapons, drugs, alcohol, tobacco, and
 * crude or sexual words (matched as whole words or word prefixes; see lib/family.ts).
 */
export const UNSUITABLE_ANSWER_ROOTS = ["weapon", "gun", "rifle", "pistol", "revolver", "bomb", "grenade", "bullet", "missile", "drug", "cocaine", "heroin", "marijuana", "alcohol", "beer", "wine", "liquor", "vodka", "whiskey", "whisky", "rum", "tequila", "booze", "cigar", "tobacco", "condom", "bra", "underwear", "lingerie", "brothel", "casino", "coffin", "corpse", "noose"];

/** OMCS IsA heads that mark a profession or a kind of person: such answers are rejected. */
export const PERSON_HEADS = ["person", "people", "job", "occupation", "profession", "worker", "man", "woman", "human", "adult", "child"];

/**
 * Temperatures from ConceptNet's /related endpoint (Numberbatch similarity). Raw similarity
 * is clamped to 0-1 (no per-answer rescaling); these thresholds on that score are mapped
 * onto the app's existing temperature scale (src/constants/relatedness.ts).
 */
export const TEMPERATURE = {
  api: "https://api.conceptnet.io",
  /** Largest result set requested from /related (verify the server's cap in the response). */
  relatedLimit: 1000,
  /** Minimum milliseconds between requests (ConceptNet allows 3600/hour; /related counts double). */
  minIntervalMs: 2100,
  retries: 3,
  thresholds: { cool: 0.2, warm: 0.4, hot: 0.6 },
} as const;

/** Labels that say nothing specific about any answer, or talk about the word itself ("word"). */
export const GENERIC_LABELS = new Set(["place", "area", "thing", "object", "item", "solid object", "circular object", "stuff", "nice", "good", "bad", "big", "small", "large", "beautiful", "important", "annoying", "useful", "common", "everywhere", "word", "term", "noun", "verb", "name", "concept", "material"]);

/** Words ignored when checking clue-word spelling, shared roots, and synonyms between clues. */
export const FUNCTION_WORDS = new Set(["a", "an", "the", "of", "in", "on", "at", "to", "for", "and", "or", "with", "by", "from", "up", "out", "into", "over", "be", "is", "are", "has", "have", "can", "used", "found", "made"]);
