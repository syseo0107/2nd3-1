"""API는 가짜 응답으로 바꿔서 확인한다. 실제 API는 부르지 않는다."""

import base64
import io
import json

import pytest
import requests
from PIL import Image

import brand_generator
from brand_app import api, config, generators
from brand_app.brief import clean_brief
from brand_app.errors import AppError

BRIEF = {"industry": "친환경 화장품", "target": "20-30대 여성", "keywords": ["자연", "순수"], "competitors": ["가상사"]}
STORY = "가" * 300
ANSWERS = {
    "이름 후보": {"names": [{"korean": k, "english": e, "meaning": "뜻"} for k, e in [("가", "Ga"), ("나", "Na"), ("다", "Da")]]},
    "슬로건 3개": {"slogans": ["하나", "둘", "셋"]},
    "브랜드 스토리를": {"story": STORY},
    "컬러 팔레트를": {
        "main": {"hex": "#2e7d32", "name": "Forest", "reason": "숲"},
        "sub": [{"hex": "#81C784", "name": "Leaf", "reason": "잎"}, {"hex": "#E8F5E9", "name": "Mist", "reason": "배경"}],
    },
    "경쟁사를 분석": {
        "competitors": [{"name": "가상사", "position": "정보 부족", "strength": "-", "gap": "-"}],
        "differentiation": ["a", "b", "c"],
    },
}


class Reply:
    def __init__(self, status, data):
        self.status_code, self.data, self.text = status, data, json.dumps(data)

    def json(self):
        return self.data


def text_reply(data):
    return Reply(200, {"choices": [{"message": {"content": "```json\n" + json.dumps(data, ensure_ascii=False) + "\n```"}}]})


def image_reply():
    buffer = io.BytesIO()
    Image.new("RGB", (32, 32), "green").save(buffer, "JPEG")
    data = base64.b64encode(buffer.getvalue()).decode()
    return Reply(200, {"candidates": [{"content": {"parts": [{"inlineData": {"mimeType": "image/jpeg", "data": data}}]}}]})


def fake_post(url, json, headers, timeout):
    if "generateContent" in url:
        return image_reply()
    prompt = json["messages"][1]["content"]
    return text_reply(next(answer for word, answer in ANSWERS.items() if word in prompt))


@pytest.fixture(autouse=True)
def setup(monkeypatch, tmp_path):
    monkeypatch.setattr(api.time, "sleep", lambda seconds: None)
    monkeypatch.setattr(requests, "post", fake_post)
    monkeypatch.setenv("AI_API_KEY", "text-key")
    monkeypatch.setenv("GEMINI_API_KEY", "image-key")
    (tmp_path / "brief.json").write_text(json.dumps(BRIEF, ensure_ascii=False), encoding="utf-8")


def run(monkeypatch, tmp_path, answers=None):
    replies = iter(answers or [str(tmp_path / "brief.json"), str(tmp_path / "out")])
    monkeypatch.setattr("builtins.input", lambda message: next(replies))
    code = brand_generator.main()
    file = tmp_path / "out" / "brand_result.json"
    return code, json.loads(file.read_text(encoding="utf-8")) if file.exists() else None


def client():
    return api.APIClient(config.load_config())


def test_full_run_saves_everything(monkeypatch, tmp_path):
    code, result = run(monkeypatch, tmp_path)
    assert code == 0 and result["errors"] == []
    assert len(result["names"]) == 3 and len(result["slogans"]) == 3 and result["story"] == STORY
    assert result["colors"]["main"]["hex"] == "#2E7D32"
    assert result["files"]["logos"] == ["logo_01.png", "logo_02.png", "logo_03.png"]
    for name in ["color_palette.png", *result["files"]["logos"]]:
        with Image.open(tmp_path / "out" / name) as image:
            assert image.format == "PNG"
    assert "text-key" not in json.dumps(result) and "image-key" not in json.dumps(result)


def test_failed_step_does_not_stop_the_rest(monkeypatch, tmp_path, capsys):
    def post(url, json, headers, timeout):
        if "generateContent" not in url and "이름 후보" in json["messages"][1]["content"]:
            return Reply(500, {})
        return fake_post(url, json, headers, timeout)

    monkeypatch.setattr(requests, "post", post)
    code, result = run(monkeypatch, tmp_path)
    assert code == 1 and result["names"] is None
    assert result["slogans"] and result["colors"] and len(result["files"]["logos"]) == 3
    assert "서버에 문제" in capsys.readouterr().out


def test_connection_error_is_reported(monkeypatch, tmp_path):
    def post(*args, **kwargs):
        raise requests.ConnectionError

    monkeypatch.setattr(requests, "post", post)
    code, result = run(monkeypatch, tmp_path)
    assert code == 1 and len(result["errors"]) == 8


@pytest.mark.parametrize("status, data", [(401, {}), (400, {"error": {"details": [{"reason": "API_KEY_INVALID"}]}})])
def test_wrong_key_message(monkeypatch, tmp_path, capsys, status, data):
    monkeypatch.setattr(requests, "post", lambda *args, **kwargs: Reply(status, data))
    run(monkeypatch, tmp_path)
    out = capsys.readouterr().out
    assert "AI_API_KEY" in out and "GEMINI_API_KEY" in out and "잘못됐거나" in out


def test_missing_keys(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(config, "ENV_KEYS", {"text": "NO_TEXT", "image": "NO_IMAGE"})
    example = json.loads((config.ROOT / "config.example.json").read_text(encoding="utf-8"))
    monkeypatch.setattr(brand_generator, "load_config", lambda: example)
    assert run(monkeypatch, tmp_path) == (1, None)
    assert "API 키가 없습니다" in capsys.readouterr().out

    example["text"]["api_key"] = "text-key"
    code, result = run(monkeypatch, tmp_path)
    assert code == 1 and result["names"] and result["files"]["logos"] == []


def test_asks_again_for_bad_path_and_uses_default_folder(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    run(monkeypatch, tmp_path, ["", "none.json", f"'{tmp_path / 'brief.json'}'", ""])
    assert (tmp_path / "output" / "brand_result.json").exists()


def test_previous_result_is_kept(monkeypatch, tmp_path):
    run(monkeypatch, tmp_path)
    run(monkeypatch, tmp_path)
    backups = list((tmp_path / "out").glob("previous_*"))
    assert len(backups) == 1 and len(list(backups[0].iterdir())) == 5


@pytest.mark.parametrize("change", [{"industry": " "}, {"keywords": []}, {"target": 3}, {"keywords": [1]}])
def test_bad_brief(change):
    with pytest.raises(AppError):
        clean_brief({**BRIEF, **change})


def test_bad_answer_is_asked_again(monkeypatch):
    bad = {**ANSWERS["컬러 팔레트를"], "main": {"hex": "green", "name": "G", "reason": "r"}}
    replies, sent = [bad, ANSWERS["컬러 팔레트를"]], []

    def post(url, json, headers, timeout):
        sent.append(list(json["messages"]))
        return text_reply(replies[len(sent) - 1])

    monkeypatch.setattr(requests, "post", post)
    assert generators.make_colors(client(), clean_brief(BRIEF), None)["main"]["hex"] == "#2E7D32"
    assert "HEX 코드가 아닙니다" in sent[1][-1]["content"]


def test_story_of_wrong_length_is_still_kept(monkeypatch):
    monkeypatch.setattr(requests, "post", lambda *args, **kwargs: text_reply({"story": "짧은 글"}))
    assert generators.make_story(client(), clean_brief(BRIEF), None) == "짧은 글"
