import json
import re
from datetime import datetime, timezone
from pathlib import Path

from openpyxl import load_workbook


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "data" / "vocab.js"

SOURCES = [
    {
        "id": "listening800",
        "title": "2026新托福听力高频800词",
        "path": Path("/Volumes/Sophie/托福/2026新托福听力高频800词 单词书版(1).xlsx"),
    },
    {
        "id": "important",
        "title": "托福重要词汇",
        "path": Path("/Volumes/Sophie/托福/托福重要词汇.xlsx"),
    },
]

SKIP_SHEETS = {"Sheet1", "口语分类", "填空常见词汇"}
SKIP_WORDS = {"单词", "word", "words", "拼写"}
SKIP_MEANINGS = {"中文解释", "释义", "meaning", "meanings"}

CJK_RE = re.compile(r"[\u3400-\u9fff]")
ASCII_ALPHA_RE = re.compile(r"[A-Za-z]")


def clean(value):
    if value is None:
        return ""
    return re.sub(r"\s+", " ", str(value).strip())


def looks_like_word(value):
    text = clean(value)
    if not text:
        return False
    lowered = text.lower()
    if lowered in SKIP_WORDS:
        return False
    if CJK_RE.search(text):
        return False
    if not ASCII_ALPHA_RE.search(text):
        return False
    if len(text) > 80:
        return False
    return True


def looks_like_meaning(value):
    text = clean(value)
    if not text:
        return False
    if text.lower() in SKIP_MEANINGS:
        return False
    if not CJK_RE.search(text):
        return False
    return True


def make_id(source_id, sheet_index, row_index, col_index, word):
    safe = re.sub(r"[^a-z0-9]+", "-", word.lower()).strip("-")[:36] or "word"
    return f"{source_id}-{sheet_index + 1}-{row_index}-{col_index + 1}-{safe}"


def row_values(row, max_cols=12):
    return [clean(cell.value) for cell in row[:max_cols]]


def extract_source(source):
    workbook = load_workbook(source["path"], read_only=True, data_only=True)
    source_meta = {"id": source["id"], "title": source["title"], "sheets": []}
    words = []

    for sheet_index, sheet_name in enumerate(workbook.sheetnames):
        if sheet_name in SKIP_SHEETS:
            continue

        sheet = workbook[sheet_name]
        sheet_word_ids = []
        blank_streak = 0
        header_word_col = None
        header_meaning_col = None

        for row_index, row in enumerate(sheet.iter_rows(min_row=1, max_col=12), start=1):
            values = row_values(row)
            if not any(values):
                blank_streak += 1
                if blank_streak >= 30 and sheet_word_ids:
                    break
                continue
            blank_streak = 0

            lowered = [value.lower() for value in values]
            if "单词" in values and "中文解释" in values:
                header_word_col = values.index("单词")
                header_meaning_col = values.index("中文解释")
                continue

            candidates = []
            if header_word_col is not None and header_meaning_col is not None:
                candidates.append((header_word_col, header_meaning_col))
            else:
                for col_index in range(len(values) - 1):
                    if values[col_index] and values[col_index + 1]:
                        candidates.append((col_index, col_index + 1))

            for word_col, meaning_col in candidates:
                word = values[word_col] if word_col < len(values) else ""
                meaning = values[meaning_col] if meaning_col < len(values) else ""
                if not (looks_like_word(word) and looks_like_meaning(meaning)):
                    continue
                entry = {
                    "id": make_id(source["id"], sheet_index, row_index, word_col, word),
                    "word": word,
                    "meaning": meaning,
                    "sourceId": source["id"],
                    "sourceTitle": source["title"],
                    "sheet": sheet_name,
                    "sheetIndex": sheet_index,
                    "row": row_index,
                }
                words.append(entry)
                sheet_word_ids.append(entry["id"])
                if header_word_col is not None:
                    break

        if sheet_word_ids:
            source_meta["sheets"].append(
                {
                    "name": sheet_name,
                    "index": sheet_index,
                    "wordIds": sheet_word_ids,
                    "count": len(sheet_word_ids),
                }
            )

    workbook.close()
    return source_meta, words


def main():
    all_sources = []
    all_words = []
    for source in SOURCES:
        meta, words = extract_source(source)
        all_sources.append(meta)
        all_words.extend(words)

    payload = {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "sources": all_sources,
        "words": all_words,
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(
        "export const VOCAB = "
        + json.dumps(payload, ensure_ascii=False, indent=2)
        + ";\n",
        encoding="utf-8",
    )
    print(f"Wrote {len(all_words)} words to {OUTPUT}")
    for source in all_sources:
        sheet_count = len(source["sheets"])
        word_count = sum(sheet["count"] for sheet in source["sheets"])
        print(f"{source['title']}: {sheet_count} sheets, {word_count} words")


if __name__ == "__main__":
    main()
