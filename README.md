# ai-image-studio

PersonaCanvas는 얼굴 특징은 유지하면서 이미지의 스타일, 의상, 배경을 바꾸는 AI 이미지 스튜디오입니다. Stitch 디자인을 바탕으로 랜딩 페이지와 편집 대시보드, 보관함, 요금제, 소셜 로그인 화면을 구성했습니다.

## 로컬 실행

```bash
npm install
npm run dev
```

브라우저에서 [http://localhost:3000](http://localhost:3000)을 엽니다.

## 화면

- `/` — 제품 랜딩 페이지
- `/dashboard` — 이미지 편집 및 생성 작업 화면
- `/gallery` — 샘플 이미지 검색, 필터, 즐겨찾기 및 다운로드
- `/billing` — Polar 요금제와 크레딧 상품 미리보기
- `/login` — Google 및 카카오 소셜 로그인 화면

현재 이미지 생성, 로그인, 결제, 사용자별 보관함은 UI 미리보기 단계입니다. 실제 서비스 동작에는 모델 API, Supabase Auth/DB/Storage, Polar 상품·체크아웃·웹훅 설정이 필요합니다. 로그인은 Google과 카카오 제공자만 사용할 예정이며, 인증 자격 증명은 클라이언트 코드에 두지 않습니다.
