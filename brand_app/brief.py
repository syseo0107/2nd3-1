"""브랜드 브리프(JSON)를 읽고 필수 항목을 확인한다."""

import json
from pathlib import Path

from .errors import AppError

TEXT_FIELDS = {"industry": "업종", "target": "타겟", "tone": "톤앤매너", "notes": "추가 요청사항"}
LIST_FIELDS = {"keywords": "키워드", "competitors": "경쟁사"}
LABELS = {**TEXT_FIELDS, **LIST_FIELDS}
REQUIRED = ("industry", "target", "keywords")


def load_brief(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        raise AppError(f"브리프 파일을 찾을 수 없습니다: {path}") from None
    except json.JSONDecodeError as exc:
        raise AppError(f"브리프의 {exc.lineno}번째 줄이 JSON 형식에 맞지 않습니다.") from None
    except UnicodeDecodeError:
        raise AppError("브리프 파일을 UTF-8 형식으로 저장해 주세요.") from None
    except OSError as exc:
        raise AppError(f"브리프 파일을 읽을 수 없습니다: {path} ({type(exc).__name__})") from None
    if not isinstance(data, dict):
        raise AppError("브리프는 { } 로 감싼 JSON이어야 합니다.")
    return clean_brief(data)


def clean_brief(data: dict) -> dict:
    brief = {}
    for field, label in TEXT_FIELDS.items():
        value = data.get(field) or ""
        if not isinstance(value, str):
            raise AppError(f"브리프의 {label}({field})은 글자로 적어 주세요.")
        brief[field] = value.strip()
    for field, label in LIST_FIELDS.items():
        value = data.get(field) or []
        if isinstance(value, str):  # "자연, 순수"처럼 적어도 받는다.
            value = value.split(",")
        if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
            raise AppError(f"브리프의 {label}({field})은 글자 목록으로 적어 주세요.")
        brief[field] = [item.strip() for item in value if item.strip()]

    missing = [f"{LABELS[field]}({field})" for field in REQUIRED if not brief[field]]
    if missing:
        raise AppError("브리프에 필수 항목이 없습니다: " + ", ".join(missing))
    return brief


def describe(brief: dict) -> str:
    """AI에게 보낼 브리프 설명. 비어 있는 항목은 뺀다."""
    lines = []
    for field in ("industry", "target", "keywords", "tone", "competitors", "notes"):
        value = brief[field]
        if value:
            lines.append(f"- {LABELS[field]}: {', '.join(value) if isinstance(value, list) else value}")
    return "\n".join(lines)
