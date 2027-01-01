"""Codyssey API 호출. 글은 채팅 주소로, 로고는 이미지 주소로 보낸다. 키는 하나를 같이 쓴다."""

import base64
import json
import time

import requests

from .config import KEY_HELP
from .errors import APIError, BadAnswer

RETRY_STATUS = {408, 429, 500, 502, 503, 504}


class APIClient:
    def __init__(self, config: dict):
        self.base_url = config["base_url"].rstrip("/")
        self.headers = {"Authorization": f"Bearer {config['api_key']}"}
        self.text_model = config["text_model"]
        self.image_model = config["image_model"]
        self.timeout = config["timeout_seconds"]
        self.max_retries = config["max_retries"]

    def ask(self, prompt: str, check, attempts: int = 3):
        """LLM에 물어 JSON으로 받고 check로 검사한다. 조건에 안 맞으면 이유를 알려 주고 다시 시킨다."""
        messages = [
            {"role": "system", "content": "너는 한국 시장을 잘 아는 브랜드 전략가다. 설명 없이 JSON 객체 하나로만 답한다."},
            {"role": "user", "content": prompt},
        ]
        usable = None
        for _ in range(attempts):
            try:
                data = self._post("텍스트", "/v1/chat/completions", {"model": self.text_model, "messages": messages})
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
        body = {"model": self.image_model, "prompt": prompt, "size": "1024x1024", "response_format": "b64_json"}
        data = self._post("이미지", "/api/v1/images", body)
        try:
            return base64.b64decode(data["result"]["images"][0]["b64_json"])
        except (KeyError, IndexError, TypeError, ValueError):
            raise APIError("이미지 API 응답에 이미지가 없습니다.") from None

    def _post(self, label: str, path: str, body: dict) -> dict:
        for attempt in range(self.max_retries + 1):
            if attempt:
                time.sleep(2 ** attempt)
            try:
                response = requests.post(self.base_url + path, json=body, headers=self.headers, timeout=self.timeout)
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
            problem = explain_status(label, response.status_code)
            if response.status_code not in RETRY_STATUS:
                break
        raise APIError(problem)


def explain_status(label: str, status: int) -> str:
    if status in (401, 403):
        return f"API 키가 잘못됐거나 {label} API를 쓸 권한이 없습니다. {KEY_HELP} (HTTP {status})"
    if status in (402, 429):
        return f"{label} API 사용 한도를 넘었거나 요청이 몰렸습니다. 잠시 뒤 다시 실행하거나 남은 토큰을 확인해 주세요. (HTTP {status})"
    if status == 404:
        return f"{label} API 주소나 모델을 찾을 수 없습니다. 설정의 base_url과 모델 이름을 확인해 주세요. (HTTP 404)"
    if status >= 500:
        return f"{label} API 서버에 문제가 있습니다. 잠시 뒤 다시 실행해 주세요. (HTTP {status})"
    return f"{label} API가 요청을 거절했습니다. (HTTP {status})"


def parse_json(answer: str) -> dict:
    """답변에서 JSON 객체를 꺼낸다. ```json 울타리가 붙어도 읽는다."""
    try:
        return json.loads(answer[answer.index("{"):answer.rindex("}") + 1])
    except ValueError:
        raise BadAnswer("JSON 형식이 아닙니다.") from None
