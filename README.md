# ai-image-studio

PersonaCanvas는 이미지의 스타일, 의상, 배경을 바꾸는 AI 이미지 스튜디오입니다. Stitch 디자인을 바탕으로 랜딩 페이지와 편집 대시보드, 보관함, 요금제, 소셜 로그인 화면을 구성했습니다.

## 로컬 실행

```bash
npm install
npm run dev
```

브라우저에서 [http://localhost:3000](http://localhost:3000)을 엽니다.

## Supabase 설정

1. `.env.example`을 `.env.local`로 복사합니다. (PowerShell: `Copy-Item .env.example .env.local`)
2. Supabase Dashboard의 `Project Settings > API Keys`에서 publishable key를 복사해 `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`에 설정합니다. `service_role` 또는 secret key는 서버 전용 `SUPABASE_SERVICE_ROLE_KEY`에만 설정하고, `NEXT_PUBLIC_` 접두사를 붙이지 마세요.
3. Supabase SQL Editor에서 [users 테이블 migration](./supabase/migrations/20261222000000_create_users_table.sql)을 실행합니다. 이 migration은 Auth 사용자를 `public.users`에 자동 동기화하는 트리거와 사용자별 RLS 정책을 만듭니다.
4. [이미지 저장소 migration](./supabase/migrations/20261222090543_create_generated_images.sql)을 실행합니다. 비공개 `generated-images` 버킷과 사용자별 접근 정책, 이미지 메타데이터 테이블을 생성합니다. 파일당 최대 크기는 20 MiB이며 PNG, JPEG, WebP를 허용합니다.
5. Supabase Authentication에서 Google 및 Kakao 제공자를 설정하고, Redirect URL 허용 목록에 `http://localhost:3000/dashboard`와 배포 환경의 `/dashboard` URL을 추가합니다. 로그인 성공 후 해당 대시보드로 이동합니다.

6. [R2 전환을 위한 DB migration](./supabase/migrations/20261223190400_prepare_r2_image_storage.sql)을 실행합니다. 기존 이미지와 신규 R2 이미지를 구분하는 저장소 종류 및 메타데이터 컬럼을 추가합니다. 기존 이미지는 자동으로 삭제되지 않습니다.

7. [이미지 생성 한도 migration](./supabase/migrations/20261224000000_add_image_generation_quotas.sql)과 [성공 요청만 집계하는 migration](./supabase/migrations/20261224114000_count_successful_generation_quotas.sql)을 순서대로 실행합니다. 로그인 사용자는 UTC 기준 하루 5회, 전체는 하루 50회까지 성공적으로 생성할 수 있으며, 실패한 요청은 한도에서 제외됩니다.

8. 비공개 R2 버킷과 해당 버킷의 객체 읽기·쓰기 권한을 가진 API 자격 증명을 준비합니다. `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_ENDPOINT`, `REPLICATE_API_TOKEN`, `SUPABASE_SERVICE_ROLE_KEY`를 서버 전용 환경 변수로 설정하세요. Vercel 프로젝트의 Environment Variables에도 등록한 뒤 다시 배포해야 합니다. `R2_ENDPOINT`에는 Cloudflare에서 제공하는 HTTPS S3 API 계정 또는 해당 버킷 주소를 사용합니다. 서비스 역할 키, Replicate 토큰, R2 키를 브라우저에 노출하거나 Git에 올리지 마세요.

전역 `AuthProvider`는 세션을 관리하고 로그인·로그아웃 상태를 모든 페이지에 제공합니다. 로그인 세션은 서버에서 확인할 수 있는 쿠키에 저장되며, 비로그인 사용자는 `/dashboard`에서 `/auth`로 이동합니다. 기존 브라우저 저장소 기반 세션은 이전되지 않으므로 다시 로그인해야 할 수 있습니다.

## 이미지 생성 및 편집

`.env.local` 또는 배포 환경에 서버 전용 `REPLICATE_API_TOKEN`, `SUPABASE_SERVICE_ROLE_KEY`와 위 R2 환경 변수를 설정하세요. 로그인 후 Ideogram 4.6으로 새 이미지를 생성하거나 참조 이미지를 편집할 수 있습니다. 결과 1장은 비공개 R2 버킷에, 메타데이터는 Supabase에 저장합니다. 성공한 생성만 사용자당 UTC 기준 하루 5회, 전체 하루 50회 한도에 반영하며 실패한 요청은 한도에서 제외됩니다. 개인 이미지는 소유권을 확인한 후 5분 동안 유효한 링크로 조회하며, 링크를 가진 사람은 만료 전까지 접근할 수 있습니다. 기존 Supabase Storage 이미지는 계속 조회할 수 있습니다. 품질은 `low`(기본값), `medium`, `high` 중 선택하며, 요청마다 선택한 품질에 따른 Replicate 요금이 발생합니다. 운영 요청은 최대 5분까지 실행될 수 있으므로 Vercel 프로젝트의 함수 실행 시간 제한도 확인하세요.

편집 참조 이미지는 900KB 이하의 PNG, JPEG, WebP만 가능하며 Replicate로 전송됩니다. 얼굴 동일성이나 특정 영역의 보존은 보장되지 않습니다. 요청 실패나 연결 종료 후에도 작업이 진행되어 요금이 발생할 수 있으므로 재요청 전 Replicate에서 상태와 과금을 확인하세요.

## 화면

- `/` — 제품 랜딩 페이지
- `/dashboard` — 이미지 편집 및 생성 작업 화면
- `/gallery` — 개인 생성 이미지 조회·다운로드, 샘플 이미지 검색·필터·즐겨찾기
- `/billing` — Polar 요금제와 크레딧 상품 미리보기
- `/auth` — Google 및 카카오 소셜 로그인
- `/login` — `/auth`로 이동하는 이전 경로

결제에는 Polar 상품·체크아웃·웹훅 설정이 추가로 필요합니다. Google과 카카오 OAuth 제공자 자격 증명은 Supabase Auth 대시보드에서 설정하며 클라이언트 코드에는 두지 않습니다. 로그인과 신규 가입은 동일한 OAuth 흐름으로 처리됩니다.
