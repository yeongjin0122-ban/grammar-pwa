# 나만의 영어 문법 문제은행 (iPad PWA)

외부 API나 백엔드 서버 없이 순수 HTML/CSS/JS로 동작하는 정적 웹 앱(PWA)입니다.

## 폴더 구성
- `index.html` — 메인 앱 (iPad Safari 전체화면 PWA 메타 포함)
- `manifest.json`, `sw.js`, `icons/` — PWA 설치 및 오프라인 캐시
- `data/questions.json` — 문제 은행 데이터 (샘플 3문항 포함)
- `css/style.css` — 아이패드 가로/세로 반응형 + 라이트/다크 모드 스타일
- `js/storage.js` — `localStorage` 저장, `id` 기준 안전 병합, JSON 백업/복원
- `js/app.js` — 복습·오답노트·문제관리·정답/해설 인라인 입력 컨트롤러
- `실행하기.bat` — PC에서 바로 열어 테스트할 수 있는 로컬 서버 실행 파일

## 아이패드(iPad)에서 영구 앱처럼 쓰는 방법 (추천: GitHub Pages / Netlify)
1. **무료 정적 호스팅에 올리기 (1분 소요)**
   - **Netlify Drop** (`https://app.netlify.com/drop`)에 `grammar_pwa` 폴더 전체를 드래그&드롭하거나, **GitHub Pages** 저장소에 올립니다.
2. **아이패드 Safari에서 홈 화면에 추가**
   - 생성된 `https://...` 주소를 아이패드 **Safari**로 엽니다.
   - 상단 **공유 버튼(□↑) → 「홈 화면에 추가」**를 누릅니다.
   - 홈 화면 아이콘으로 실행하면 주소창 없는 전체화면 앱으로 작동하며, 오프라인에서도 매일 복습할 수 있습니다.
3. **새 문제 추가 방법 (2가지)**
   - **앱 안에서 바로 추가**: `문제 관리 · 오답노트` 탭 → `+ 새 문제 추가` 또는 `{ } JSON 붙여넣기`
   - **파일로 업데이트**: `data/questions.json`에 새 문항을 추가해 재배포하면, 기존 `localStorage`의 맞힘/틀림·마지막 풀이 날짜는 `id` 기준으로 보존되고 새 문제만 안전하게 병합됩니다.
