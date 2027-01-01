"""LLM으로 브랜드 텍스트 요소를 만든다.

항목마다 지시문과 검사 함수가 한 쌍이다. 검사에 걸리면 APIClient.ask가 이유를 붙여 다시 시킨다.
"""

import re

from .brief import describe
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


def _brand_line(name: dict | None) -> str:
    return f"\n- 브랜드 이름: {name['korean']} ({name['english']}), {name['meaning']}" if name else ""


def make_names(api, brief: dict) -> list[dict]:
    prompt = f"""아래 브리프에 맞는 브랜드 이름 후보 5개를 지어 줘.

[브리프]
{describe(brief)}

[조건]
- 후보마다 한글 이름(korean), 영문 이름(english), 의미와 유래(meaning)를 함께 쓴다.
- korean은 한글로, english는 영문 알파벳으로 쓴다. 두 이름은 소리나 뜻이 이어져야 한다.
- 다섯 후보의 작명 방식을 서로 다르게 한다. (합성어, 순우리말, 은유, 외국어 등)
- 경쟁사 이름이나 이미 널리 알려진 브랜드 이름과 비슷하게 짓지 않는다.
- meaning은 한국어 한두 문장으로 쓴다.

{{"names": [{{"korean": "", "english": "", "meaning": ""}}]}}"""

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
    prompt = f"""아래 브랜드의 슬로건 3개를 써 줘.

[브리프]
{describe(brief)}{_brand_line(name)}

[조건]
- 한국어로 쓰고, 한 개는 25자 이내로 한다.
- 톤앤매너가 있으면 그 말투를 따른다.
- 세 슬로건은 강조점을 서로 다르게 한다. (제품의 가치, 고객의 변화, 브랜드의 태도)
- "최고", "1위"처럼 증명할 수 없는 말은 쓰지 않는다.

{{"slogans": ["", "", ""]}}"""

    def check(data):
        slogans = _list(data, "slogans", 3, 3)
        if not all(isinstance(slogan, str) and slogan.strip() for slogan in slogans):
            raise BadAnswer("비어 있는 슬로건이 있습니다.")
        return [slogan.strip() for slogan in slogans]

    return api.ask(prompt, check)


def make_story(api, brief: dict, name: dict | None) -> str:
    prompt = f"""아래 브랜드의 브랜드 스토리를 써 줘.

[브리프]
{describe(brief)}{_brand_line(name)}

[조건]
- 공백을 포함해 300자 안팎({STORY_MIN}~{STORY_MAX}자)의 한국어 글 한 편으로 쓴다.
- 탄생 배경, 철학, 비전을 이 순서로 모두 담되 소제목은 붙이지 않는다.
- 아직 없는 브랜드이므로 창업 연도, 수상, 판매량, 인증 같은 사실을 지어내지 않는다.

{{"story": ""}}"""

    def check(data):
        story = _text(data, "story")
        if not STORY_MIN <= len(story) <= STORY_MAX:
            raise BadAnswer(f"스토리가 {len(story)}자입니다. {STORY_MIN}~{STORY_MAX}자로 맞춰야 합니다.", usable=story)
        return story

    return api.ask(prompt, check)


def make_colors(api, brief: dict, name: dict | None) -> dict:
    prompt = f"""아래 브랜드에 어울리는 컬러 팔레트를 추천해 줘.

[브리프]
{describe(brief)}{_brand_line(name)}

[조건]
- 메인 컬러(main) 1개와 서브 컬러(sub) 3개를 고른다.
- hex는 #2E7D32처럼 # 뒤에 여섯 자리로 쓴다. 같은 색을 두 번 쓰지 않는다.
- name은 짧은 영문 색 이름, reason은 고른 이유를 한국어 한 문장으로 쓴다.
- 서브 컬러에는 배경으로 쓸 밝은 색을 하나 넣는다.

{{"main": {{"hex": "", "name": "", "reason": ""}}, "sub": [{{"hex": "", "name": "", "reason": ""}}]}}"""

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
    prompt = f"""아래 브랜드의 경쟁사를 분석하고 차별화 포인트를 제안해 줘.

[브리프]
{describe(brief)}{_brand_line(name)}

[조건]
- 경쟁사마다 브랜드 인상(position), 강점(strength), 우리가 파고들 틈(gap)을 한국어 한 문장씩 쓴다.
- competitors는 브리프에 적힌 경쟁사 {len(brief['competitors'])}곳을 빠짐없이, 그 이름 그대로 쓴다.
- 잘 모르는 브랜드는 지어내지 말고 position에 "정보 부족"이라고 쓴다. 매출이나 점유율 같은 수치는 쓰지 않는다.
- 차별화 포인트(differentiation)는 바로 실행할 수 있는 내용으로 3개 쓴다.

{{"competitors": [{{"name": "", "position": "", "strength": "", "gap": ""}}], "differentiation": ["", "", ""]}}"""

    def check(data):
        count = len(brief["competitors"])
        rows = [{field: _text(item, field) for field in ("name", "position", "strength", "gap")}
                for item in _list(data, "competitors", count, count)]
        points = _list(data, "differentiation", 3, 3)
        if not all(isinstance(point, str) and point.strip() for point in points):
            raise BadAnswer("비어 있는 차별화 포인트가 있습니다.")
        return {"competitors": rows, "differentiation": [point.strip() for point in points]}

    return api.ask(prompt, check)
