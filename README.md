# AI 브랜드 아이덴티티 생성기

브랜드 브리프(JSON)를 입력하면 이름, 슬로건, 스토리, 컬러 팔레트, 로고 시안을 만들어 폴더에 저장하는 CLI 프로그램입니다. 텍스트는 LLM API로, 로고는 이미지 생성 API로 만듭니다.

같은 일을 브라우저에서 하고 결과를 한 화면에서 보는 [웹페이지](https://2nd3-1.uxdbea.com)도 있습니다. 미션 본체는 `brand_generator.py`이고, 웹페이지는 결과를 확인하기 쉽게 더한 것입니다.

## 설치

Python 3.10 이상이 필요합니다.

```bash
python3 -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp config.example.json config.json
```

`config.json`의 `api_key`에 Codyssey API의 OpenAI 방식 키를 넣습니다. 글과 로고를 이 키 하나로 만듭니다. 이 파일은 `.gitignore`에 있어 GitHub에 올라가지 않습니다.

파일에 적고 싶지 않으면 환경변수로 넣습니다. 둘 다 있으면 환경변수를 먼저 씁니다.

```bash
export AI_API_KEY="발급받은 키"
```

로고 모델은 `image_model`에서 바꿉니다. `gpt-image-2`가 기본값이고 `gemini-2.5-flash-image`도 쓸 수 있습니다.

## 실행

```bash
python brand_generator.py
```

브리프 파일 경로(`brief.json`)를 입력하고, 출력 폴더를 입력합니다. 출력 폴더에서 그냥 엔터를 누르면 `./output`에 저장합니다.

`output/` 폴더에 `brief.json`으로 실제 실행한 결과가 들어 있습니다.

### 브리프 항목

| 항목 | 뜻 | 필수 |
|---|---|---|
| `industry` | 업종 | O |
| `target` | 타겟 | O |
| `keywords` | 키워드 목록 | O |
| `tone` | 톤앤매너 | |
| `competitors` | 경쟁사 목록. 있으면 경쟁사 분석도 합니다 | |
| `notes` | 추가 요청사항 | |

### 저장되는 파일

| 파일 | 내용 |
|---|---|
| `brand_result.json` | 이름 후보, 슬로건, 스토리, 컬러, 경쟁사 분석, 실패한 단계 |
| `color_palette.png` | 메인 컬러와 서브 컬러 |
| `logo_01.png` ~ `logo_03.png` | 심벌, 심벌과 이름, 이름 글자 로고 |

같은 폴더에 다시 실행하면 이전 결과는 `previous_날짜_시각` 폴더로 옮깁니다.

## 동작 흐름

```mermaid
flowchart LR
  B["brief.json"] --> N["1. 이름 후보"]
  N -->|첫 번째 후보| S["2. 슬로건"] --> T["3. 스토리"] --> C["4. 컬러"]
  C -->|HEX 코드| P["color_palette.png"]
  C -->|이름과 컬러| L["5. 로고 PNG"]
  L --> A["보너스: 경쟁사 분석"] --> R["brand_result.json"]
```

- **텍스트와 이미지의 연결:** LLM이 정한 첫 번째 이름과 컬러를 로고 지시문에 넣어, 글과 그림이 같은 브랜드를 가리키게 합니다.
- **AI 답 검사:** 개수, HEX 형식, 스토리 글자 수(250~350자)를 코드로 확인합니다. 맞지 않으면 이유를 붙여 최대 3번까지 시킵니다. 스토리는 끝까지 글자 수를 못 맞추면 마지막 글을 그대로 씁니다.
- **팔레트 이미지:** matplotlib으로 HEX 색 사각형을 그립니다. 메인 컬러를 더 넓게 칠하고, 글자색은 배경 밝기에 맞춰 고릅니다.
- **로고 저장:** API가 JPEG로 답해도 Pillow로 바꿔 PNG로 저장합니다.

## 오류가 났을 때

한 단계가 실패하면 이유를 출력하고 다음 단계로 넘어갑니다. 실패한 단계는 `brand_result.json`의 `errors`에도 남습니다.

| 상황 | 프로그램의 대응 |
|---|---|
| 키가 없음 | 넣을 곳을 알려 주고 끝냅니다 |
| 키가 잘못됨 | 단계마다 확인할 곳을 알려 줍니다 |
| 연결 끊김, 사용량 초과, 서버 오류 | 2초, 4초 뒤 다시 시도하고, 그래도 안 되면 다음 단계로 갑니다 |
| 이름 생성 실패 | 브리프만으로 나머지를 만들고, 로고는 글자 없는 심벌만 그립니다 |
| 브리프 파일이 없거나 형식이 틀림 | 이유를 알려 주고 경로를 다시 묻습니다 |

## 보너스 과제

- **경쟁사 분석:** 브리프의 `competitors`마다 인상, 강점, 빈틈을 정리하고 차별화 포인트 3개를 제안합니다. 웹 검색 없이 LLM이 아는 내용으로만 쓰므로, 실제로 쓰기 전에 사실을 확인해야 합니다.
- **다국어 네이밍:** 이름 후보마다 한글 이름과 영문 이름을 함께 만듭니다.

이름과 로고는 시안입니다. 상표 등록 여부는 확인하지 않습니다.

## 웹페이지

```mermaid
flowchart LR
  B["브라우저<br>web/"] -->|브리프와 접속 암호| W["Cloudflare Worker<br>worker/, API 키 보관"]
  W --> T["LLM API"]
  W --> I["이미지 생성 API"]
```

- "예시 결과 보기"는 접속 암호 없이 화면을 보여 줍니다. 예시는 `brief.json`으로 실제 실행한 결과(`output/`)입니다.
- 지시문은 파이썬 본체와 같은 `prompts/` 파일을 씁니다. 답 검사 규칙은 `brand_app/generators.py`와 `worker/src/text.js`에 각각 있으므로, 한쪽을 고치면 다른 쪽도 고칩니다.
- 이름을 먼저 만든 뒤 나머지를 동시에 요청합니다. 실패한 항목만 다시 만들 수 있습니다.
- 다른 이름 후보를 고르면 컬러는 그대로 두고 나머지를 새로 만듭니다. 이름마다 만든 결과가 남아 서로 비교할 수 있습니다.
- "전체 저장"은 `output/`과 같은 파일을 ZIP 하나로 내려받습니다.
- 결과는 서버에 저장하지 않습니다. 적던 브리프와 최근 결과 10개만 그 브라우저에 남습니다.
- 이미 정한 이름이 있으면 적어 넣을 수 있습니다. 이때는 이름을 새로 짓지 않고 그 이름으로 나머지를 만듭니다. 웹페이지에만 있는 기능입니다.
- 로고, 컬러, 슬로건, 스토리, 경쟁사 분석은 하나씩 다시 만들고 이전 것과 바꿔 볼 수 있습니다.
- `main`에 푸시하면 Cloudflare가 자동으로 배포합니다.

Worker `2nd3-1`에는 Secret 두 개가 필요합니다.

| Secret | 값 |
|---|---|
| `AI_API_KEY` | Codyssey의 OpenAI 방식 키 |
| `ACCESS_CODE` | 직접 정한 접속 암호. 남이 AI 사용량을 쓰지 못하게 막습니다 |

## 코드 구조

| 파일 | 역할 |
|---|---|
| `brand_generator.py` | 입력, 단계 진행, 결과 저장 |
| `brand_app/config.py` | 설정과 API 키 읽기 |
| `brand_app/brief.py` | 브리프 읽기와 필수 항목 확인 |
| `brand_app/api.py` | API 호출, 재시도, 오류 안내 |
| `prompts/` | AI에게 보내는 지시문 |
| `brand_app/generators.py` | 텍스트 생성과 답 검사 |
| `brand_app/images.py` | 팔레트 그리기, 로고 지시문, PNG 저장 |
| `web/` | 웹페이지 화면 |
| `worker/` | 웹페이지 서버 |

## 테스트

```bash
pip install -r requirements-dev.txt
python -m pytest
```

테스트는 가짜 API 응답을 쓰므로 키가 없어도 되고 비용도 들지 않습니다.

글꼴은 나눔고딕(SIL Open Font License, `fonts/OFL.txt`)입니다.
