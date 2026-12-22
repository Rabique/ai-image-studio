# ai-image-studio

PersonaCanvas는 얼굴 특징은 유지하면서 이미지의 스타일, 의상, 배경을 바꾸는 AI 이미지 스튜디오입니다. Stitch 디자인을 바탕으로 랜딩 페이지와 편집 대시보드, 보관함, 요금제, 소셜 로그인 화면을 구성했습니다.

## 로컬 실행

```bash
npm install
npm run dev
```

브라우저에서 [http://localhost:3000](http://localhost:3000)을 엽니다.

## Supabase 설정

1. `.env.example`을 `.env.local`로 복사합니다. (PowerShell: `Copy-Item .env.example .env.local`)
2. Supabase Dashboard의 `Project Settings > API Keys`에서 publishable key를 복사해 `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`에 설정합니다. `service_role` 또는 secret key는 브라우저용 환경 변수에 넣지 마세요.
3. Supabase SQL Editor에서 [users 테이블 migration](./supabase/migrations/20261222000000_create_users_table.sql)을 실행합니다. 이 migration은 Auth 사용자를 `public.users`에 자동 동기화하는 트리거와 사용자별 RLS 정책을 만듭니다.
4. Supabase Authentication에서 Google 및 Kakao 제공자를 설정하고, Redirect URL 허용 목록에 `http://localhost:3000/dashboard`와 배포 환경의 `/dashboard` URL을 추가합니다. 로그인 성공 후 해당 대시보드로 이동합니다.

전역 `AuthProvider`는 세션을 관리하고 로그인·로그아웃 상태를 모든 페이지에 제공합니다. 로그인 세션은 서버에서 확인할 수 있는 쿠키에 저장되며, 비로그인 사용자는 `/dashboard`에서 `/auth`로 이동합니다. 기존 브라우저 저장소 기반 세션은 이전되지 않으므로 다시 로그인해야 할 수 있습니다.

## 화면

- `/` — 제품 랜딩 페이지
- `/dashboard` — 이미지 편집 및 생성 작업 화면
- `/gallery` — 샘플 이미지 검색, 필터, 즐겨찾기 및 다운로드
- `/billing` — Polar 요금제와 크레딧 상품 미리보기
- `/auth` — Google 및 카카오 소셜 로그인
- `/login` — `/auth`로 이동하는 이전 경로

이미지 생성, 결제, 사용자별 보관함에는 모델 API, Supabase Storage, Polar 상품·체크아웃·웹훅 설정이 추가로 필요합니다. Google과 카카오 OAuth 제공자 자격 증명은 Supabase Auth 대시보드에서 설정하며 클라이언트 코드에는 두지 않습니다. 로그인과 신규 가입은 동일한 OAuth 흐름으로 처리됩니다.
