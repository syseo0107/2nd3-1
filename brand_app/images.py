"""컬러 팔레트와 로고 시안을 PNG로 저장한다."""

import io
import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")  # 창을 띄우지 않고 파일로만 저장한다.
import matplotlib.pyplot as plt
from matplotlib.font_manager import FontProperties
from PIL import Image

from .brief import describe
from .config import ROOT
from .errors import APIError

FONT = FontProperties(fname=ROOT / "fonts" / "NanumGothic-Regular.ttf")

LOGO = json.loads((ROOT / "prompts" / "logo.json").read_text(encoding="utf-8"))


def _ink(hex_code: str) -> str:
    """배경색 위에서 더 또렷한 글자색을 고른다. 검정과 흰색 중 나은 쪽은 대비가 늘 4.5:1을 넘는다."""
    light = [int(hex_code[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    red, green, blue = [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in light]
    return "#000000" if red * 0.2126 + green * 0.7152 + blue * 0.0722 > 0.179 else "#FFFFFF"


def save_palette(colors: dict, title: str, path: Path) -> None:
    """메인 컬러는 넓게, 서브 컬러는 좁게 칠해 비중을 보여 준다."""
    swatches = [("메인", 2.0, colors["main"])] + [("서브", 1.0, color) for color in colors["sub"]]
    figure, axis = plt.subplots(figsize=(10, 4.5), dpi=160)
    left = 0.0
    for role, width, color in swatches:
        axis.add_patch(plt.Rectangle((left, 0), width, 1, color=color["hex"]))
        for y, text, size in ((0.25, role, 11), (0.16, color["hex"], 14), (0.08, color["name"], 9)):
            axis.text(left + 0.08, y, text.replace("$", r"\$"), color=_ink(color["hex"]),
                      fontproperties=_sized(size), va="center")
        left += width
    axis.set_xlim(0, left)
    axis.set_ylim(0, 1)
    axis.axis("off")
    axis.set_title(title.replace("$", r"\$"), fontproperties=_sized(16), loc="left", pad=12)
    figure.savefig(path, bbox_inches="tight", facecolor="white")
    plt.close(figure)


def _sized(size: int) -> FontProperties:
    font = FONT.copy()
    font.set_size(size)
    return font


def logo_prompt(brief: dict, name: dict | None, colors: dict | None, index: int) -> str:
    # 이름 생성이 실패했으면 글자가 필요한 로고 대신 심벌만 그린다.
    style = LOGO["styles"][index] if name else f"{LOGO['styles'][0]} Direction {index + 1}, different from other drafts."
    lines = [LOGO["intro"], f"Style: {style}", "Brand brief (Korean):", describe(brief)]
    if name and index > 0:
        lines.append(LOGO["name_rule"].replace("[[NAME]]", name["english"]))
    if colors:
        codes = ", ".join(color["hex"] for color in colors["sub"])
        lines.append(LOGO["color_rule"].replace("[[MAIN]]", colors["main"]["hex"]).replace("[[SUB]]", codes))
    return "\n".join([*lines, LOGO["outro"]])


def save_png(content: bytes, path: Path) -> None:
    """API가 JPEG를 줘도 진짜 PNG로 바꿔 저장한다."""
    try:
        with Image.open(io.BytesIO(content)) as image:
            image.load()
            if image.mode not in ("RGB", "RGBA"):
                image = image.convert("RGB")
            image.save(path, "PNG")
    except (OSError, SyntaxError) as exc:
        raise APIError(f"받은 이미지를 PNG로 저장하지 못했습니다. ({type(exc).__name__})") from None
