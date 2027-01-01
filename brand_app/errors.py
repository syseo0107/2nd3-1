"""프로그램에서 쓰는 오류 종류."""


class AppError(Exception):
    """입력이나 설정이 잘못됐을 때. 메시지를 그대로 사용자에게 보여 준다."""


class APIError(Exception):
    """API 호출이 실패했을 때. 그 단계만 건너뛰고 다음 단계로 넘어간다."""


class BadAnswer(Exception):
    """AI 답이 조건에 맞지 않을 때. 메시지를 AI에게 돌려주고 다시 시킨다.

    usable에 값이 있으면, 끝까지 조건을 못 맞춰도 그 값은 쓸 수 있다는 뜻이다.
    """

    def __init__(self, message: str, usable=None):
        super().__init__(message)
        self.usable = usable
