import type { IngredientCorrection, IngredientMapping } from "./recipe-types.ts";

const aliases = [
  ["soy sauce", "soy sauces", "간장", "진간장", "양조간장", "국간장"],
  ["peanut", "peanuts", "groundnut", "groundnuts", "땅콩"],
  ["shrimp", "shrimps", "prawn", "prawns", "새우"],
  ["green onion", "green onions", "spring onion", "spring onions", "scallion", "scallions", "대파", "쪽파"],
  ["onion", "onions", "양파"], ["garlic", "마늘"], ["potato", "potatoes", "감자"],
  ["tomato", "tomatoes", "토마토"], ["egg", "eggs", "달걀", "계란"],
  ["milk", "우유"], ["butter", "버터"], ["olive oil", "올리브 오일", "올리브유"],
  ["sesame", "참깨"], ["sesame oil", "참기름"], ["wheat", "밀"], ["walnut", "walnuts", "호두"],
  ["almond", "almonds", "아몬드"], ["pistachio", "pistachios", "피스타치오"],
  ["salt", "소금"], ["sugar", "설탕"], ["pepper", "후추"],
  ["honey", "꿀"], ["beef", "소고기", "쇠고기"], ["chicken", "닭고기"], ["pork", "돼지고기"],
  ["bacon", "베이컨"], ["cabbage", "양배추"], ["flour", "밀가루"], ["cheese", "치즈"],
  ["ginger", "생강"], ["mustard", "겨자"], ["lemon", "레몬"], ["rice", "쌀"], ["cooked rice", "밥"],
  ["tofu", "두부"], ["carrot", "carrots", "당근"], ["zucchini", "courgette", "주키니"],
  ["cucumber", "cucumbers", "오이"], ["mushroom", "mushrooms", "버섯"], ["spinach", "시금치"],
  ["sesame seed", "sesame seeds", "통깨"], ["vinegar", "식초"], ["mayonnaise", "마요네즈"],
  ["pasta", "파스타"], ["bread", "빵"], ["chicken breast", "chicken breasts", "닭가슴살", "닭 가슴살"],
  ["pork belly", "삼겹살"], ["red potato", "red potatoes", "붉은 감자", "빨간 감자"],
  ["apple", "apples", "사과"], ["pear", "pears", "배"], ["canned tuna", "참치 통조림", "참치캔"],
  ["eggplant", "eggplants", "aubergine", "aubergines", "가지"],
  ["bell pepper", "bell peppers", "capsicum", "피망"], ["chickpea", "chickpeas", "garbanzo bean", "garbanzo beans", "병아리콩"],
  ["baking soda", "bicarbonate of soda", "베이킹소다", "베이킹 소다"],
  ["powdered sugar", "icing sugar", "confectioners sugar", "슈가파우더", "슈가 파우더"],
];

const replacements = new Map(aliases.flatMap(([canonical, ...variants]) =>
  variants.map(variant => [variant, canonical] as const)));
const variants = [...replacements.keys()].sort((a, b) => b.length - a.length);
const aliasPattern = new RegExp(`(?:^| )(${variants.join("|")})(?= |$)`, "gu");

export function normalizeIngredient(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .replace(aliasPattern, (match, ingredient: string) =>
      (match.startsWith(" ") ? " " : "") + replacements.get(ingredient));
}

function splitTerms(value: string): string[] {
  return [...new Set(value.split(/[,，;；\n·、]/u).map(term => term.trim()).filter(Boolean))];
}

export function ingredientTerms(value: string): string[] {
  return [...new Set(splitTerms(value).map(normalizeIngredient).filter(Boolean))];
}

export function containsIngredient(value: string, terms: string[]): boolean {
  const normalized = ` ${normalizeIngredient(value)} `;
  return terms.some(term => normalized.includes(` ${term} `));
}

const englishName = /^[\p{Script=Latin}0-9]+(?: [\p{Script=Latin}0-9]+)*$/u;

export function ingredientMappings(value: string, corrections: IngredientCorrection[] = []): IngredientMapping[] {
  const corrected = new Map(corrections.map(({ term, english }) => [term, normalizeIngredient(english)]));
  return splitTerms(value).map(term => {
    const standard = normalizeIngredient(term);
    if (englishName.test(standard) && /\p{Script=Latin}/u.test(standard)) {
      return { term, standard, status: /\p{Script=Hangul}/u.test(term) ? "mapped" : "standard" };
    }
    const confirmation = corrected.get(term);
    if (confirmation && englishName.test(confirmation) && /\p{Script=Latin}/u.test(confirmation)) {
      return { term, standard: confirmation, status: "confirmed" };
    }
    return { term, standard: null, status: "unconfirmed" };
  });
}

export function mappedTerms(mappings: IngredientMapping[]): string[] {
  return [...new Set(mappings.flatMap(({ standard }) => standard ? [standard] : []))];
}

export function exclusionPattern(terms: string[]): string | null {
  if (!terms.length) return null;
  // Terms and variants consist of normalized letters, digits and spaces.
  const groups = [...aliases].sort((a, b) => b[0].length - a[0].length);
  const alternatives = terms.map(term => {
    let remaining = term;
    const parts = [];
    while (remaining) {
      const group = groups.find(([canonical]) => remaining === canonical || remaining.startsWith(canonical + " "));
      const part = group?.[0] ?? remaining.split(" ", 1)[0];
      parts.push(group && group.length > 1 ? "(?:" + group.join("|") + ")" : part);
      remaining = remaining.slice(part.length).trimStart();
    }
    return parts.join(" ");
  });
  return "(^| )(?:" + alternatives.join("|") + ")( |$)";
}
