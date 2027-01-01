"""API 호출. 텍스트는 OpenAI 방식 LLM API, 이미지는 Gemini API를 쓴다."""

import base64
import json
import time

import requests

from .config import ENV_KEYS
from .errors import APIError, BadAnswer

RETRY_STATUS = {408, 429, 500, 502, 503, 504}


class APIClient:
    def __init__(self, config: dict):
        self.text = config["text"]
        self.image = config["image"]
        self.timeout = config["timeout_seconds"]
        self.max_retries = config["max_retries"]

    def ask(self, prompt: str, check, attempts: int = 3):
        """LLM에 물어 JSON으로 받고 check로 검사한다. 조건에 안 맞으면 이유를 알려 주고 다시 시킨다."""
        messages = [
            {"role": "system", "content": "너는 한국 시장을 잘 아는 브랜드 전략가다. 설명 없이 JSON 객체 하나로만 답한다."},
            {"role": "user", "content": prompt},
        ]
        url = self.text["base_url"].rstrip("/") + "/chat/completions"
        headers = {"Authorization": f"Bearer {self.text['api_key']}"}
        usable = None
        for _ in range(attempts):
            try:
                data = self._post("text", url, headers, {"model": self.text["model"], "messages": messages})
            except APIError:
                if usable is not None:
                    return usable
                raise
            try:
                answer = data["choices"][0]["message"]["content"] or ""
            except (KeyError, IndexError, TypeError):
                raise APIError("텍스트 API 응답에 답변이 없습니다.") from None
            try:
                return check(parse_json(answer))
            except BadAnswer as exc:
                problem = str(exc)
                usable = exc.usable if exc.usable is not None else usable
            messages += [
                {"role": "assistant", "content": answer},
                {"role": "user", "content": f"조건에 맞지 않습니다: {problem} 고쳐서 전체 JSON을 다시 답해 주세요."},
            ]
        if usable is not None:
            return usable
        raise APIError(f"AI가 {attempts}번 모두 조건에 맞지 않는 답을 했습니다. ({problem})")

    def draw(self, prompt: str) -> bytes:
        """이미지 한 장을 만들어 파일 내용(bytes)으로 돌려준다."""
        url = f"{self.image['base_url'].rstrip('/')}/models/{self.image['model']}:generateContent"
        body = {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"responseModalities": ["IMAGE"], "imageConfig": {"aspectRatio": "1:1"}},
        }
        data = self._post("image", url, {"x-goog-api-key": self.image["api_key"]}, body)
        try:
            candidate = data["candidates"][0]
            for part in candidate.get("content", {}).get("parts", []):
                if "inlineData" in part:
                    return base64.b64decode(part["inlineData"]["data"])
            reason = candidate.get("finishReason", "이유 없음")
        except (KeyError, IndexError, TypeError, AttributeError, ValueError):
            reason = "응답 형식이 다름"
        raise APIError(f"이미지 API가 이미지를 주지 않았습니다. ({reason})")

    def _post(self, section: str, url: str, headers: dict, body: dict) -> dict:
        label = {"text": "텍스트", "image": "이미지"}[section]
        if not getattr(self, section)["api_key"]:
            raise APIError(f"{label} API 키가 없습니다. {key_help(section)}")
        for attempt in range(self.max_retries + 1):
            if attempt:
                time.sleep(2 ** attempt)
            try:
                response = requests.post(url, json=body, headers=headers, timeout=self.timeout)
            except (requests.Timeout, requests.ConnectionError) as exc:
                problem = f"{label} API에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요. ({type(exc).__name__})"
                continue
            except requests.RequestException as exc:
                raise APIError(f"{label} API 요청을 보내지 못했습니다. base_url을 확인해 주세요. ({type(exc).__name__})") from None
            if response.status_code == 200:
                try:
                    return response.json()
                except ValueError:
                    raise APIError(f"{label} API 응답이 JSON 형식이 아닙니다.") from None
            problem = explain_status(section, label, response)
            if response.status_code not in RETRY_STATUS:
                break
        raise APIError(problem)


def key_help(section: str) -> str:
    return f"환경변수 {ENV_KEYS[section]} 또는 config.json의 {section}.api_key를 확인해 주세요."


def explain_status(section: str, label: str, response) -> str:
    status = response.status_code
    # Gemini는 잘못된 키에 401이 아니라 400(API_KEY_INVALID)으로 답한다.
    if status in (401, 403) or "API_KEY_INVALID" in response.text:
        return f"{label} API 키가 잘못됐거나 권한이 없습니다. {key_help(section)} (HTTP {status})"
    if status in (402, 429):
        return f"{label} API 사용 한도를 넘었거나 결제가 필요합니다. 잠시 뒤 다시 실행하거나 결제 상태를 확인해 주세요. (HTTP {status})"
    if status == 404:
        return f"{label} API 주소나 모델을 찾을 수 없습니다. config.json의 base_url과 model을 확인해 주세요. (HTTP 404)"
    if status >= 500:
        return f"{label} API 서버에 문제가 있습니다. 잠시 뒤 다시 실행해 주세요. (HTTP {status})"
    return f"{label} API가 요청을 거절했습니다. (HTTP {status})"


def parse_json(answer: str) -> dict:
    """답변에서 JSON 객체를 꺼낸다. ```json 울타리가 붙어도 읽는다."""
    try:
        return json.loads(answer[answer.index("{"):answer.rindex("}") + 1])
    except ValueError:
        raise BadAnswer("JSON 형식이 아닙니다.") from None
