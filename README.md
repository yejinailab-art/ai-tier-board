# AI 모델 티어 보드

모델(또는 무엇이든)을 S·A·B·C·D와 "심사중", "은퇴" 자리에 놓고, 둘씩 비교해 투표하고, 순위가 바뀐 날짜를 남기는 정적 웹 페이지입니다. 서버와 빌드 과정이 없습니다.

| 밝은 화면 | 어두운 화면 |
|---|---|
| ![예시 보드, 밝은 화면](docs/board-light.png) | ![예시 보드, 어두운 화면](docs/board-dark.png) |

그림은 `src/render.js`가 그린 PNG입니다. **모델 이름, 순위, 한 줄 평은 모두 지어낸 예시이며 실제 모델에 대한 평가가 아닙니다.**

## 30초 시작

Node.js 22 이상이 필요합니다.

```sh
npm start        # http://localhost:4173
```

설치할 런타임 의존성은 없습니다. 아무 정적 호스팅에 폴더를 그대로 올려도 됩니다. ES 모듈을 쓰기 때문에 `index.html`을 파일로 바로 열면 동작하지 않습니다.

## 기능

- **옮기기**: 마우스로 끌기, 터치로 길게 눌러 끌기, 키보드(스페이스로 들고 화살표로 옮긴 뒤 스페이스로 놓기, Esc로 취소). 카드를 열어 자리를 고를 수도 있습니다.
- **한 줄 평**: 카드를 누르면 이름, 한 줄 평, 자리, 그 카드의 이력이 열립니다.
- **변경 이력**: 티어가 바뀔 때마다 날짜, 이전 자리, 새 자리, 직접/투표 여부가 남습니다. 카드에는 마지막 변경이 ▲2, ▼1처럼 보입니다.
- **둘 중 뭐가 나아?**: 두 모델 중 하나를 고르면 표가 쌓이고 티어가 계산됩니다. 카드마다 표 수와 막대가 보여 순위의 근거가 얼마나 되는지 알 수 있습니다.
- **되돌리기 / 다시 하기**: 50단계까지, 새로고침 뒤에도 남습니다(localStorage).
- **공유 링크**: 보드 전체를 압축해 주소의 `#` 뒤에 넣습니다. `#` 뒤는 서버로 전송되지 않습니다. 링크를 받은 사람은 한 줄 평과 이력까지 볼 수 있습니다.
- **내보내기**: JSON 저장과 가져오기, 보드 PNG, 이력 PNG.
- 밝은 화면과 어두운 화면, aria-live 안내, 움직임 줄이기 설정 반영.

## 동작 방식

| 파일 | 역할 |
|---|---|
| `src/state.js` | 순수 리듀서, 되돌리기 기록, 외부 데이터 정리(`sanitize`) |
| `src/rating.js` | 브래들리-테리 모형, 다음 질문 고르기 |
| `src/share.js` | URL 해시(deflate + base64url)와 JSON |
| `src/render.js` | 캔버스 렌더러. 페이지의 PNG 저장과 Node(`@napi-rs/canvas`)가 함께 사용 |
| `src/app.js`, `view.js`, `drag.js` | 화면, 끌기, 키보드 |

**표에서 티어로.** 카드마다 실력값 θ를 두고 `P(i가 j를 이김) = 1 / (1 + e^(θj − θi))`로 놓은 뒤, 가능도가 가장 큰 θ를 뉴턴법으로 찾습니다. 모든 카드가 실력 0인 가상 상대와 0.5승 0.5패를 했다고 두기 때문에 전승한 카드도 값이 무한대가 되지 않습니다. `p = 1 / (1 + e^(−θ))`는 "이 보드의 평균 상대를 이길 확률"로 읽고, 80 / 60 / 40 / 20%를 S / A / B / C의 아래쪽 경계로 씁니다.

- 3표 이상 받은 카드만 투표로 움직입니다. 나머지는 직접 놓은 자리에 남습니다.
- 경계에서 왔다 갔다 하지 않도록, 이미 놓인 카드는 경계를 3%p 넘어야 옮깁니다. 그래서 티어는 표의 순서에도 조금 영향을 받습니다.
- 같은 날 투표로 여러 번 바뀐 카드는 이력 한 줄로 합칩니다.
- 다음 질문은 표가 가장 적은 카드에서 시작해, 결과가 가장 불확실한 상대를 붙입니다.
- 순위는 **이 보드 안에서의 상대 순위**입니다. 카드를 넣고 빼면 달라집니다.

**입력 처리.** 사용자 글자는 `textContent`와 속성으로만 화면에 들어갑니다. 공유 링크, JSON, 저장된 데이터는 모두 `sanitize`를 거치고, 압축을 푼 크기는 1MB로 제한합니다. 페이지에는 외부 요청을 막는 CSP가 있습니다.

## 테스트

```sh
npm ci
npm test
```

Node.js 22.24에서 실행한 결과: `tests 39, pass 39, fail 0`.

리듀서, 되돌리기, URL·JSON 왕복, 손상된 링크와 압축 폭탄, 시드 5개 × 가상 투표 1,500표에서 정해 둔 순서 복원, XSS, 키보드 이동, 포인터 끌기, PNG 크기, 카드 60장 배치, 두 화면의 글자 대비 4.5:1 이상을 확인합니다.

`npm run capture`는 소개 영상을 만듭니다(ffmpeg 필요). 리듀서와 투표 계산의 실제 결과를 `src/render.js`로 한 프레임씩 그립니다.

## 한계

- 화면 테스트는 jsdom에서 했습니다. jsdom은 레이아웃을 계산하지 않으므로, **실제 브라우저와 휴대폰에서의 모양, 터치 감각, 스크린리더 동작은 아직 확인하지 않았습니다.** 360px 폭은 CSS로 대응했지만 눈으로 확인한 것은 아닙니다.
- 페이지의 PNG 저장 버튼도 브라우저에서 눌러 보지 않았습니다. 같은 렌더러의 출력은 Node에서 확인했습니다.
- 카드는 60장, 이력은 200줄까지입니다. 이력이 길면 공유 링크도 길어져 일부 메신저에서 잘릴 수 있습니다.
- 여러 사람의 표를 실시간으로 모으지 않습니다. 표는 이 브라우저 안에만 있습니다.
- `CompressionStream`을 지원하는 브라우저가 필요합니다.

## Third-party

실행에 필요한 npm 패키지는 없습니다.

| 이름 | 용도 | 라이선스 |
|---|---|---|
| Pretendard 1.3.9 | 글꼴(`fonts/`에 포함, 테스트용 npm 패키지) | OFL-1.1, `fonts/LICENSE-Pretendard.txt` |
| jsdom | 테스트 | MIT |
| @napi-rs/canvas | 테스트, 영상 | MIT |

## 라이선스

코드는 MIT입니다. [LICENSE](LICENSE)를 보세요.

---

## English

A static tier board: S/A/B/C/D rows plus "in review" and "retired". Move cards by mouse, touch or keyboard, write one-line reviews, and keep a dated history of rank changes. A pairwise vote mode fits a Bradley-Terry model and shows how many votes back each card. State lives in localStorage with undo/redo, and can be shared as a compressed URL hash, JSON or PNG. No server, no build step, no runtime dependencies.

```sh
npm start             # http://localhost:4173, Node.js 22+
npm ci && npm test    # 39 tests, all passing on Node.js 22.24
```

All model names, ranks and reviews in the sample are invented and labelled as such. The page was tested with jsdom only; its look and touch behaviour in real browsers have not been checked yet. The interface is in Korean. Code: MIT. Pretendard font: OFL-1.1.
