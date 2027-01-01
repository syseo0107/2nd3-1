"""설정을 읽는다.

config.example.json이 기본값이고, config.json에 적은 값이 그 위를 덮는다.
API 키는 환경변수가 있으면 환경변수를 먼저 쓴다.
"""

import json
import os
from pathlib import Path

from .errors import AppError

ROOT = Path(__file__).resolve().parent.parent
ENV_KEY = "AI_API_KEY"
KEY_HELP = f"환경변수 {ENV_KEY} 또는 config.json의 api_key를 확인해 주세요."


def _read(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, UnicodeDecodeError) as exc:
        raise AppError(f"설정 파일을 읽을 수 없습니다: {path.name} ({type(exc).__name__})") from None
    except json.JSONDecodeError as exc:
        raise AppError(f"{path.name}의 {exc.lineno}번째 줄이 JSON 형식에 맞지 않습니다.") from None
    if not isinstance(data, dict):
        raise AppError(f"{path.name}은 {{ }} 로 감싼 JSON이어야 합니다.")
    return data


def load_config(root: Path = ROOT) -> dict:
    config = _read(root / "config.example.json")
    if (root / "config.json").exists():
        config.update(_read(root / "config.json"))

    key = os.environ.get(ENV_KEY, "").strip() or str(config["api_key"] or "").strip()
    # HTTP 헤더에는 영문, 숫자, 기호만 넣을 수 있다.
    if not key.isascii():
        raise AppError("API 키에 한글이 섞여 있습니다. 발급받은 키를 그대로 넣어 주세요.")
    config["api_key"] = key
    if config["logo_count"] not in (2, 3):
        raise AppError("설정의 logo_count는 2 또는 3이어야 합니다.")
    return config
