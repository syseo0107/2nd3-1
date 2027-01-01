"""AI 브랜드 아이덴티티 생성기. 사용법: python brand_generator.py"""

import json
import sys
from datetime import datetime
from pathlib import Path

from brand_app import generators, images
from brand_app.api import APIClient, key_help
from brand_app.brief import load_brief
from brand_app.config import load_config
from brand_app.errors import APIError, AppError

DEFAULT_OUTPUT = "./output"
RESULT_FILES = ("brand_result.json", "color_palette.png", "logo_*.png")


def to_path(answer: str) -> Path:
    """터미널에 파일을 끌어다 놓으면 붙는 따옴표와 역슬래시를 없앤다."""
    answer = answer.strip().strip("'\"")
    if sys.platform != "win32":
        answer = answer.replace("\\ ", " ")
    return Path(answer).expanduser()


def ask_brief() -> dict:
    while True:
        answer = input("브리프 파일 경로를 입력하세요: ")
        if not answer.strip():
            print("  파일 경로는 꼭 입력해야 합니다. 예: brief.json")
            continue
        try:
            return load_brief(to_path(answer))
        except AppError as exc:
            print(f"  {exc}")


def ask_output() -> Path:
    while True:
        folder = to_path(input(f"출력 폴더 경로를 입력하세요 (엔터 시 {DEFAULT_OUTPUT}): ").strip() or DEFAULT_OUTPUT)
        try:
            folder.mkdir(parents=True, exist_ok=True)
            return folder
        except OSError as exc:
            print(f"  이 폴더는 쓸 수 없습니다: {folder} ({type(exc).__name__})")


def keep_previous(folder: Path) -> None:
    """전에 만든 결과가 있으면 하위 폴더로 옮겨 이번 결과와 섞이지 않게 한다."""
    old = [file for pattern in RESULT_FILES for file in folder.glob(pattern)]
    if old:
        backup = folder / f"previous_{datetime.now():%Y%m%d_%H%M%S}"
        backup.mkdir()
        for file in old:
            file.rename(backup / file.name)
        print(f"이전 결과는 {backup} 폴더로 옮겼습니다.")


class Run:
    """한 번의 실행. 단계가 실패하면 이유를 남기고 다음 단계로 넘어간다."""

    def __init__(self):
        self.errors = []

    def step(self, title: str, work):
        print(f"\n{title} 생성 중..." if "분석" not in title else f"\n{title} 중...")
        return self.attempt(title, work)

    def attempt(self, title: str, work):
        try:
            return work()
        except (APIError, OSError) as exc:
            print(f"  - 실패: {exc}")
            self.errors.append({"step": title, "message": str(exc)})
            return None


def generate(brief: dict, folder: Path, config: dict) -> dict:
    api, run = APIClient(config), Run()

    names = run.step("[1/5] 브랜드 네이밍", lambda: generators.make_names(api, brief))
    for item in names or []:
        print(f"  - {item['korean']} ({item['english']}): {item['meaning']}")
    name = names[0] if names else None  # 뒤 단계는 첫 번째 후보를 기준으로 만든다.

    slogans = run.step("[2/5] 슬로건", lambda: generators.make_slogans(api, brief, name))
    for slogan in slogans or []:
        print(f'  - "{slogan}"')

    story = run.step("[3/5] 브랜드 스토리", lambda: generators.make_story(api, brief, name))
    if story:
        print(f"  - 스토리 생성 완료 ({len(story)}자)")

    colors = run.step("[4/5] 컬러 팔레트", lambda: generators.make_colors(api, brief, name))
    palette_file = None
    if colors:
        print(f"  - 메인: {colors['main']['hex']} ({colors['main']['name']})")
        print(f"  - 서브: {', '.join(color['hex'] for color in colors['sub'])}")
        title = f"{name['korean']} ({name['english']})" if name else "컬러 팔레트"

        def draw_palette():
            images.save_palette(colors, title, folder / "color_palette.png")
            return "color_palette.png"

        palette_file = run.attempt("[4/5] 컬러 팔레트 이미지", draw_palette)
        if palette_file:
            print(f"  - 저장: {folder / palette_file}")

    def draw_logo(index: int) -> str:
        file = f"logo_{index + 1:02d}.png"
        images.save_png(api.draw(images.logo_prompt(brief, name, colors, index)), folder / file)
        return file

    print("\n[5/5] 로고 시안 생성 중...")
    logos = []
    for index in range(config["image"]["count"]):
        file = run.attempt(f"[5/5] 로고 시안 {index + 1}", lambda: draw_logo(index))
        if file:
            logos.append(file)
            print(f"  - 저장: {folder / file}")

    analysis = None
    if brief["competitors"]:
        analysis = run.step("[보너스] 경쟁사 분석", lambda: generators.analyze_competitors(api, brief, name))
        for point in (analysis or {}).get("differentiation", []):
            print(f"  - {point}")

    return {
        "created_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "models": {"text": config["text"]["model"], "image": config["image"]["model"]},
        "brief": brief,
        "names": names,
        "selected_name": name,
        "slogans": slogans,
        "story": story,
        "colors": colors,
        "competitor_analysis": analysis,
        "files": {"palette": palette_file, "logos": logos},
        "errors": run.errors,
    }


def main() -> int:
    print("🎨 AI 브랜드 아이덴티티 생성기\n")
    try:
        config = load_config()
        missing = [section for section in ("text", "image") if not config[section]["api_key"]]
        if len(missing) == 2:
            raise AppError("API 키가 없습니다.\n  - 텍스트: " + key_help("text") + "\n  - 이미지: " + key_help("image"))
        if missing:
            label, skipped = {"text": ("텍스트", "이름, 슬로건, 스토리, 컬러"), "image": ("이미지", "로고")}[missing[0]]
            print(f"⚠️ {label} API 키가 없어 {skipped} 단계는 실패합니다. {key_help(missing[0])}\n")
        brief = ask_brief()
        folder = ask_output()
        keep_previous(folder)
        result = generate(brief, folder, config)
        (folder / "brand_result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    except AppError as exc:
        print(f"❌ {exc}")
        return 1
    except OSError as exc:
        print(f"❌ 결과를 저장하지 못했습니다: {exc}")
        return 1
    except (KeyboardInterrupt, EOFError):
        print("\n중단했습니다.")
        return 1

    print(f"\n  - 저장: {folder / 'brand_result.json'}")
    if result["errors"]:
        print(f"⚠️ {len(result['errors'])}개 항목이 실패했습니다. 나머지 결과는 {folder} 폴더에 있습니다.")
        return 1
    print(f"✅ 완료! {folder} 폴더를 확인하세요.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
