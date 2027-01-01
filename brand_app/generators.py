"""LLM으로 브랜드 텍스트 요소를 만든다.

지시문은 prompts/ 폴더에 있고, 웹페이지 서버(worker/)도 같은 파일을 쓴다.
항목마다 답을 확인하는 check 함수가 있다. 검사에 걸리면 APIClient.ask가 이유를 붙여 다시 시킨다.
"""

import re

from .brief import describe
from .config import ROOT
from .errors import BadAnswer

STORY_MIN, STORY_MAX = 250, 350
HEX = re.compile(r"#[0-9A-Fa-f]{6}")


def _text(item, field: str) -> str:
    value = item.get(field) if isinstance(item, dict) else None
    if not isinstance(value, str) or not value.strip():
        raise BadAnswer(f"{field} 값이 비어 있습니다.")
    return value.strip()


def _list(data: dict, field: str, low: int, high: int) -> list:
    items = data.get(field)
    if not isinstance(items, list) or not low <= len(items) <= high:
        count = f"{low}개" if low == high else f"{low}~{high}개"
        raise BadAnswer(f"{field}는 {count}여야 합니다.")
    return items


def _prompt(file: str, brief: dict, name: dict | None = None) -> str:
    facts = describe(brief)
    if name:
        facts += f"\n- 브랜드 이름: {name['korean']} ({name['english']}), {name['meaning']}"
    template = (ROOT / "prompts" / f"{file}.txt").read_text(encoding="utf-8")
    return template.strip().replace("[[BRIEF]]", facts)


def make_names(api, brief: dict) -> list[dict]:
    prompt = _prompt("names", brief)

    def check(data):
        names = [{field: _text(item, field) for field in ("korean", "english", "meaning")}
                 for item in _list(data, "names", 3, 5)]
        for name in names:
            if not re.search("[가-힣]", name["korean"]):
                raise BadAnswer("korean은 한글 이름이어야 합니다.")
            if not re.search("[A-Za-z]", name["english"]) or re.search("[가-힣]", name["english"]):
                raise BadAnswer("english는 영문 이름이어야 합니다.")
        if len({name["korean"] for name in names}) < len(names):
            raise BadAnswer("같은 이름이 두 번 나왔습니다.")
        return names

    return api.ask(prompt, check)


def make_slogans(api, brief: dict, name: dict | None) -> list[str]:
    prompt = _prompt("slogans", brief, name)

    def check(data):
        slogans = _list(data, "slogans", 3, 3)
        if not all(isinstance(slogan, str) and slogan.strip() for slogan in slogans):
            raise BadAnswer("비어 있는 슬로건이 있습니다.")
        return [slogan.strip() for slogan in slogans]

    return api.ask(prompt, check)


def make_story(api, brief: dict, name: dict | None) -> str:
    prompt = _prompt("story", brief, name)

    def check(data):
        story = _text(data, "story")
        if not STORY_MIN <= len(story) <= STORY_MAX:
            raise BadAnswer(f"스토리가 {len(story)}자입니다. {STORY_MIN}~{STORY_MAX}자로 맞춰야 합니다.", usable=story)
        return story

    return api.ask(prompt, check)


def make_colors(api, brief: dict, name: dict | None) -> dict:
    prompt = _prompt("colors", brief, name)

    def read(item):
        color = {field: _text(item, field) for field in ("hex", "name", "reason")}
        if not HEX.fullmatch(color["hex"]):
            raise BadAnswer(f"{color['hex']}는 HEX 코드가 아닙니다.")
        color["hex"] = color["hex"].upper()
        return color

    def check(data):
        colors = {"main": read(data.get("main")), "sub": [read(item) for item in _list(data, "sub", 2, 3)]}
        codes = [colors["main"]["hex"]] + [color["hex"] for color in colors["sub"]]
        if len(set(codes)) < len(codes):
            raise BadAnswer("같은 색이 두 번 나왔습니다.")
        return colors

    return api.ask(prompt, check)


def analyze_competitors(api, brief: dict, name: dict | None) -> dict:
    prompt = _prompt("competitors", brief, name)

    def check(data):
        count = len(brief["competitors"])
        rows = [{field: _text(item, field) for field in ("name", "position", "strength", "gap")}
                for item in _list(data, "competitors", count, count)]
        points = _list(data, "differentiation", 3, 3)
        if not all(isinstance(point, str) and point.strip() for point in points):
            raise BadAnswer("비어 있는 차별화 포인트가 있습니다.")
        return {"competitors": rows, "differentiation": [point.strip() for point in points]}

    return api.ask(prompt, check)
