import ast
import json
import re
import unicodedata
from collections import Counter, defaultdict, deque
from pathlib import Path
from random import Random
from tempfile import NamedTemporaryFile

import pandas as pd


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "data/raw/RAW_recipes.csv"
OUTPUT = ROOT / "data/processed"
DATASET_URL = "https://www.kaggle.com/datasets/shuyangli94/food-com-recipes-and-user-interactions"
SEED = 42
MAX_VALID_MINUTES = 1440
SAMPLE_FILES = {"recipes_sample.json": 30, "recipes_1000.json": 1000, "recipes.json": 5000}

FOOD_TYPES = {
    "breakfast": {"breakfast", "brunch"},
    "appetizer": {"appetizers", "snacks"},
    "soup": {"soups-stews"},
    "salad": {"salads"},
    "sandwich": {"sandwiches", "burgers"},
    "pasta": {"pasta", "pasta-rice-and-grains", "rice"},
    "dessert": {"desserts", "cookies-and-brownies", "cakes", "pies-and-tarts"},
    "bread": {"breads"},
    "beverage": {"beverages"},
    "sauce": {"sauces", "condiments-etc", "dips"},
    "main": {"main-dish"},
    "side": {"side-dishes"},
}

ALIASES = {
    "scallion": "green onion", "spring onion": "green onion",
    "garbanzo bean": "chickpea", "garbanzo": "chickpea",
    "aubergine": "eggplant", "courgette": "zucchini",
    "capsicum": "bell pepper", "bicarbonate of soda": "baking soda",
    "confectioner's sugar": "powdered sugar", "confectioners' sugar": "powdered sugar",
    "icing sugar": "powdered sugar", "all purpose flour": "all-purpose flour",
    "plain flour": "all-purpose flour", "cilantro leaf": "cilantro",
    "fresh coriander": "cilantro", "fresh coriander leaf": "cilantro",
    "caster sugar": "superfine sugar", "castor sugar": "superfine sugar",
}
SINGULAR = {
    "tomatoes": "tomato", "potatoes": "potato", "leaves": "leaf",
    "cloves": "clove", "cherries": "cherry", "strawberries": "strawberry",
    "blueberries": "blueberry", "raspberries": "raspberry",
    "chilies": "chili", "chillies": "chili", "chiles": "chili",
    "peaches": "peach", "pears": "pear", "apples": "apple", "oranges": "orange",
    "zucchinis": "zucchini", "courgettes": "courgette", "aubergines": "aubergine",
    **{
        word + "s": word for word in (
            "egg", "onion", "pepper", "carrot", "mushroom", "bean", "chickpea",
            "scallion", "radish", "cucumber", "lemon", "lime", "avocado", "banana",
            "olive", "almond", "walnut", "raisin", "lentil", "rib", "breast",
            "thigh", "fillet", "shrimp", "prawn", "noodle", "pea", "seed",
            "floret", "stalk", "sprig", "beet", "date", "pickle", "tortilla",
        ) if word != "radish"
    },
    "radishes": "radish",
}


def parse_list(value):
    # CSV의 파이썬 리터럴 목록은 코드 실행 없이 문자열 배열로 읽는다.
    try:
        parsed = ast.literal_eval(value)
    except (SyntaxError, ValueError, TypeError):
        return []
    if not isinstance(parsed, list) or any(not isinstance(item, str) for item in parsed):
        return []
    return [item for item in parsed if item.strip()]


def normalize_ingredient(value):
    term = unicodedata.normalize("NFKC", value).casefold().replace("’", "'")
    term = " ".join(term.split())
    # 확인된 복수형만 바꿔 종이나 가공 상태를 나타내는 표현은 보존한다.
    term = re.sub(r"\b[a-z]+\b", lambda match: SINGULAR.get(match[0], match[0]), term)
    return ALIASES.get(term, term)


def food_type(tags):
    tag_set = {tag.strip().casefold() for tag in tags}
    return next((name for name, matches in FOOD_TYPES.items() if tag_set & matches), "other")


def select_indices(groups):
    # 유형마다 고정 시드로 섞고 번갈아 뽑아 작은 부분집합도 여러 유형을 포함하게 한다.
    rng = Random(SEED)
    buckets = []
    for name in sorted(groups):
        indices = groups[name].copy()
        rng.shuffle(indices)
        buckets.append(deque(indices))
    rng.shuffle(buckets)
    buckets = deque(buckets)
    selected = []
    while buckets and len(selected) < max(SAMPLE_FILES.values()):
        bucket = buckets.popleft()
        selected.append(bucket.popleft())
        if bucket:
            buckets.append(bucket)
    return selected


def difficulty(minutes, n_ingredients, n_steps):
    # 시간, 재료 수, 단계 수 중 가장 높은 구간을 난이도 추정치로 사용한다.
    if minutes > 45 or n_ingredients > 10 or n_steps > 10:
        return "advanced"
    if minutes > 25 or n_ingredients > 6 or n_steps > 5:
        return "intermediate"
    return "beginner"


def build_recipe(row):
    ingredients = parse_list(row.ingredients)
    normalized = [normalize_ingredient(item) for item in ingredients]
    steps = parse_list(row.steps)
    tags = parse_list(row.tags)
    name = row.name.strip()
    description = row.description.strip() or None
    minutes = int(row.minutes)
    lines = [f"Name: {name}", f"Ingredients: {', '.join(ingredients)}"]
    if normalized != ingredients:
        lines.append(f"Normalized ingredients: {', '.join(normalized)}")
    if description:
        lines.append(f"Description: {description}")
    if tags:
        lines.append(f"Tags: {', '.join(tags)}")
    lines.append(f"Time: {minutes} minutes")
    return {
        "id": int(row.id),
        "name": name,
        "description": description,
        "ingredients": ingredients,
        "normalized_ingredients": normalized,
        "minutes": minutes,
        "steps": steps,
        "tags": tags,
        "n_ingredients": len(ingredients),
        "n_steps": len(steps),
        "difficulty_estimate": difficulty(minutes, len(ingredients), len(steps)),
        "embedding_text": "\n".join(lines),
        "source_url": None,
        "source_dataset": DATASET_URL,
    }


def write_json(path, records):
    # 파일 작성이 끝난 뒤 교체해 저장 중 오류가 나도 해당 결과 파일을 보존한다.
    temporary = None
    try:
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as target:
            temporary = Path(target.name)
            json.dump(records, target, ensure_ascii=False, indent=2)
            target.write("\n")
        temporary.replace(path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def main():
    raw = pd.read_csv(SOURCE, dtype=str, keep_default_na=False)
    missing = {column: int(raw[column].str.strip().eq("").sum()) for column in raw}
    duplicate_rows = raw.duplicated()
    nonblank_ids = raw.loc[raw["id"].str.strip().ne(""), "id"].str.strip()
    audit = {
        "raw_count": len(raw),
        "columns": raw.columns.tolist(),
        "blank_by_column": missing,
        "duplicate_rows": int(duplicate_rows.sum()),
        "duplicate_id_occurrences": int(nonblank_ids.duplicated().sum()),
        "duplicate_name_occurrences": int(raw.loc[raw["name"].str.strip().ne(""), "name"]
                                          .str.strip().str.casefold().duplicated().sum()),
    }

    rejected = Counter()
    clean_count = 0
    seen_ids = set()
    groups = defaultdict(list)
    eligible_types = {}
    # 삭제 사유는 처음 걸린 규칙 하나로 집계하고 이름이 같아도 원본 ID가 다르면 남긴다.
    for row in raw.loc[~duplicate_rows].itertuples():
        if not row.id.strip().isascii() or not row.id.strip().isdecimal() or int(row.id) < 1 or not row.name.strip():
            rejected["invalid_id_or_name"] += 1
            continue
        if not re.fullmatch(r"[0-9]{1,4}", row.minutes.strip()) or not 1 <= int(row.minutes) <= MAX_VALID_MINUTES:
            rejected["invalid_minutes"] += 1
            continue
        ingredients = parse_list(row.ingredients)
        steps = parse_list(row.steps)
        if not ingredients or not steps:
            rejected["missing_or_invalid_ingredients_or_steps"] += 1
            continue
        recipe_id = int(row.id)
        if recipe_id in seen_ids:
            rejected["duplicate_id_after_validation"] += 1
            continue
        seen_ids.add(recipe_id)
        clean_count += 1

        if int(row.minutes) <= 60 and len(ingredients) <= 12:
            category = food_type(parse_list(row.tags))
            groups[category].append(row.Index)
            eligible_types[row.Index] = category

    selected = select_indices(groups)
    recipes = [build_recipe(row) for row in raw.loc[selected].itertuples(index=False)]
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for filename, requested_count in SAMPLE_FILES.items():
        write_json(OUTPUT / filename, recipes[:requested_count])

    audit.update(
        removed_after_exact_duplicates=dict(rejected),
        clean_count=clean_count,
        eligible_count=len(eligible_types),
        seed=SEED,
        saved_counts={filename: min(size, len(recipes)) for filename, size in SAMPLE_FILES.items()},
        food_types=dict(Counter(eligible_types[index] for index in selected)),
        sample=[
            {"id": recipe["id"], "name": recipe["name"], "minutes": recipe["minutes"],
             "n_ingredients": recipe["n_ingredients"], "food_type": eligible_types[index],
             "difficulty_estimate": recipe["difficulty_estimate"]}
            for index, recipe in zip(selected[:5], recipes[:5])
        ],
    )
    print(json.dumps(audit, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
