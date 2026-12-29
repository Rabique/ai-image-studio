# ai-image-studio

PersonaCanvas는 이미지의 스타일, 의상, 배경을 바꾸는 AI 이미지 스튜디오입니다. Stitch 디자인을 바탕으로 랜딩 페이지와 편집 대시보드, 보관함, 요금제, 소셜 로그인 화면을 구성했습니다.

## 로컬 실행

```bash
npm install
npm run dev
```

브라우저에서 [http://localhost:3000](http://localhost:3000)을 엽니다.

## Supabase 설정

Migration은 파일 순서대로 적용하고 Supabase migration 이력에도 기록하세요. SQL Editor에서 직접 실행하면 이력이 자동으로 기록되지 않습니다.

1. `.env.example`을 `.env.local`로 복사합니다. (PowerShell: `Copy-Item .env.example .env.local`)
2. Supabase Dashboard의 `Project Settings > API Keys`에서 publishable key를 복사해 `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`에 설정합니다. `service_role` 또는 secret key는 서버 전용 `SB_SECRET_KEY` 또는 `SUPABASE_SERVICE_ROLE_KEY`에 설정하고, `NEXT_PUBLIC_` 접두사를 붙이지 마세요. 둘 다 설정된 경우 `SUPABASE_SERVICE_ROLE_KEY`가 우선합니다.
3. [users 테이블 migration](./supabase/migrations/20261222025857_create_users_table.sql)을 적용합니다. 이 migration은 Auth 사용자를 `public.users`에 자동 동기화하는 트리거와 사용자별 RLS 정책을 만듭니다.
4. [이미지 저장소 migration](./supabase/migrations/20261222090543_create_generated_images.sql)을 적용합니다. 비공개 `generated-images` 버킷과 사용자별 접근 정책, 이미지 메타데이터 테이블을 생성합니다. 파일당 최대 크기는 20 MiB이며 PNG, JPEG, WebP를 허용합니다.
5. Supabase Authentication에서 Google 및 Kakao 제공자를 설정하고, Redirect URL 허용 목록에 `http://localhost:3000/dashboard`와 배포 환경의 `/dashboard` URL을 추가합니다. 로그인 성공 후 해당 대시보드로 이동합니다.

6. [R2 전환을 위한 DB migration](./supabase/migrations/20261224050242_prepare_r2_image_storage.sql)을 적용합니다. 기존 이미지와 신규 R2 이미지를 구분하는 저장소 종류 및 메타데이터 컬럼을 추가합니다. 기존 이미지는 자동으로 삭제되지 않습니다.

7. [Polar 크레딧 migration](./supabase/migrations/20261224050403_add_polar_credit_billing.sql)을 적용합니다. 이 migration은 FIFO 크레딧 원장, 이미지 생성 예약·정산, Polar 웹훅 중복 방지, 구독 기간과 환불 상태를 저장합니다. 생성 요청의 RPM/RPD 제한은 DB가 아닌 Upstash에서 관리합니다.

   기존에 적용된 migration의 버전은 운영 Supabase 프로젝트의 이력과 일치합니다. 새 migration은 별도로 적용해야 합니다. 다른 프로젝트에 이전 버전의 migration이 적용되어 있다면 이력을 확인하고 별도로 조정하세요. 운영 DB에 이전 quota 함수가 없다면 생성하지 않아도 됩니다.

8. [9:16 이미지 비율 migration](./supabase/migrations/20261224080531_add_9_16_image_aspect_ratio.sql)을 적용합니다. 기존 2:3 및 3:2 이미지 메타데이터는 유지됩니다.

9. 비공개 R2 버킷과 해당 버킷의 객체 읽기·쓰기 권한을 가진 API 자격 증명을 준비합니다. `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_ENDPOINT`, `REPLICATE_API_TOKEN`과 Supabase 서버 전용 키를 환경 변수로 설정하세요. Vercel 프로젝트의 Environment Variables에도 등록한 뒤 다시 배포해야 합니다. `R2_ENDPOINT`에는 Cloudflare에서 제공하는 HTTPS S3 API 계정 또는 해당 버킷 주소를 사용합니다. 서비스 역할 키, Replicate 토큰, R2 키를 브라우저에 노출하거나 Git에 올리지 마세요.

전역 `AuthProvider`는 세션을 관리하고 로그인·로그아웃 상태를 모든 페이지에 제공합니다. 로그인 세션은 서버에서 확인할 수 있는 쿠키에 저장되며, 비로그인 사용자는 `/dashboard`에서 `/auth`로 이동합니다. 기존 브라우저 저장소 기반 세션은 이전되지 않으므로 다시 로그인해야 할 수 있습니다.

## Polar 및 Upstash 결제 설정

Polar 연동은 서버 API를 사용하므로 Node 20 환경을 유지하며, Polar SDK를 브라우저에 포함하지 않습니다. `.env.example`을 `.env.local`로 복사한 뒤 다음 값을 설정합니다.

- `APP_URL`: 로컬은 `http://localhost:3000`, 운영은 실제 서비스 주소(예: `https://www.ai-personacanvas.art`)
- `POLAR_ENVIRONMENT`: 초기 검증 시 `sandbox` 사용. 실제 결제를 시작할 때만 `production`으로 변경
- `POLAR_ACCESS_TOKEN`: 체크아웃 생성, 고객 세션 생성, 구독 조회·변경 및 상품 조회·변경(`products:read`, `products:write`) 권한이 있는 서버 전용 Polar 토큰
- `POLAR_PRODUCT_START`, `POLAR_PRODUCT_STANDARD`, `POLAR_PRODUCT_PREMIUM`, `POLAR_PRODUCT_TOPUP`: Polar에서 생성한 각 상품 ID
- `POLAR_WEBHOOK_SECRET`: Polar 웹훅 endpoint 생성 후 받은 서명 secret
- `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`: Upstash Redis의 REST URL과 토큰

Polar Sandbox에 다음 상품을 직접 생성하고, 가격 통화는 KRW로 설정하세요. 매월 구독 상품은 월간 반복 결제, Top-up은 일회성 결제입니다.
아래는 초기 설정이며 구독 가격과 크레딧은 이후 관리자 페이지에서 변경할 수 있습니다.

| 상품 | 가격 | 지급 크레딧 | High 품질 한도 |
| --- | ---: | ---: | --- |
| Start | 월 ₩3,900 | 주기마다 20 | High 미지원 |
| Standard | 월 ₩19,000 | 주기마다 100 | High 미지원 |
| Premium | 월 ₩29,000 | 주기마다 150 | 구독 주기마다 5회 |
| 크레딧 충전 | ₩10,000 | 주문마다 50 | 주문마다 5회 |

Polar Dashboard에서 Webhook endpoint를 `/api/webhooks/polar`로 추가하고, `raw` 형식·API version `2026-10`·`order.created`, `order.updated`, `order.paid`, `order.refunded`, `refund.created`, `refund.updated`, `subscription.updated` 이벤트를 선택합니다. 웹훅은 Standard Webhooks 서명을 검증하며 `order.paid`가 확인된 뒤에만 크레딧을 지급합니다. 성공 URL 이동만으로는 크레딧을 지급하지 않습니다. 구독 관련 이벤트는 Polar의 최신 구독을 다시 조회하므로 토큰에 구독 조회 및 변경 권한이 필요합니다.

Polar 고객 포털 설정에서 **Enable subscription plan changes**를 꺼 주세요. 플랜 변경은 앱의 결제 화면에서 예약하며, Polar API의 `next_period` 정책으로 다음 결제 주기에 적용하고 중간 추가 과금은 하지 않습니다. 고객 포털의 결제 수단 관리와 구독 해지는 계속 이용할 수 있습니다.

결제 화면의 구독 취소는 현재 결제 주기 종료 시 적용됩니다. 종료 전에 **구독 재개**를 누르면 취소 예약을 철회하고 기존 일정대로 갱신합니다. 예약된 플랜 변경이 있다면 구독 취소 전에 현재 플랜의 **예약 변경 취소**로 해제해야 합니다. 취소·재개 요청 후 Polar 응답과 `subscription.updated` 웹훅이 앱에 반영된 상태를 확인하며, 동기화가 지연되거나 결과가 불확실할 때는 재요청 전에 Polar 구독결제관리에서 확인하세요. 구독 주기 크레딧은 주기 종료 시 만료되지만 별도 충전 크레딧은 유지됩니다.

구독 재개 배포 시에는 **최신 웹훅 처리 코드를 먼저 배포한 뒤** [웹훅 순서 보호 migration](./supabase/migrations/20261229014151_order_polar_subscription_events.sql)을 적용하세요. Migration이 적용되기 전에는 재개 요청이 차단됩니다. 기존 웹훅 코드가 실행 중인 환경에 migration을 먼저 적용하면 구독 결제 웹훅 처리가 실패할 수 있습니다. 운영 적용 전 격리된 DB에서 [순서 검증 SQL](./tests/polar-webhook-ordering.sql)을 실행하고 Polar Sandbox에서 실제 취소·재개와 갱신을 검증하세요. 이 SQL은 테스트용 사용자와 결제 데이터를 만들므로 운영 DB에서는 실행하지 마세요.

이후 [Polar 구독 동기화 migration](./supabase/migrations/20261229021719_reconcile_polar_subscriptions.sql)을 적용하고 새 앱 코드를 배포하세요. 결제 화면은 Polar의 현재 구독과 예약을 확인해 DB를 동기화하며, 동기화에 실패하면 구독 변경을 막고 오류를 표시합니다. Polar가 예약 변경 시 구독의 수정 시각을 갱신하지 않을 수 있으므로 동기화에는 DB 리비전 검사를 사용합니다.

환불은 주문 후 7일 이내이고 해당 주문 크레딧을 전혀 사용하지 않은 경우만 허용합니다. Polar에서 환불하기 전에 주문 상태와 크레딧 사용 여부를 확인하세요. 환불 웹훅은 조건을 만족하면 해당 주문의 크레딧을 회수하고, 조건을 벗어나거나 일부 환불된 주문은 수동 확인 대상으로 기록합니다.

결제·환불 이력 migration 적용 후 최신 웹훅 코드를 배포하고 위의 이벤트를 활성화하세요. `payment_history`는 Polar 주문 스냅샷, `refund_requests`는 앱의 환불 신청, `polar_refunds`는 부분 환불을 포함한 실제 Polar 환불을 별도로 보관합니다. 직접 환불된 내역은 신청 없이 기록되며, 신청과의 연결은 Polar 환불 metadata의 `refund_request_id`가 같은 환경·주문과 일치할 때만 이루어집니다. 이 테이블은 서비스 역할 전용이며 관리자 API는 서버에서 관리자 권한을 별도로 검증합니다.

## 관리자 페이지

[관리자 요금제 migration](./supabase/migrations/20261229060421_add_admin_plan_credit_settings.sql)을 기존 migration 다음에 적용하고 최신 앱 코드를 배포합니다. `/admin/login`에서 기존 Google·카카오 계정으로 로그인하며 `public.users.role = 'admin'`인 계정만 관리자 페이지와 API에 접근할 수 있습니다. 신규 가입자의 역할은 자동으로 지정되지 않습니다.

회원과 결제 내역은 조회 전용이며 각 목록은 최근 100건을 표시합니다. 환불 요청의 검토 상태와 메모는 기록할 수 있지만 이 기능은 **실제 Polar 환불을 실행하지 않습니다**. 고객이 환불을 신청하는 화면도 별도로 제공하지 않습니다.

관리자 요금제 화면은 설정된 `POLAR_ENVIRONMENT`의 Polar 상품 가격을 직접 수정합니다. 신규 결제에만 가격이 적용되며 기존 구독자의 가격은 유지됩니다. 크레딧 설정은 이후 신규·갱신 주문부터 적용하고 이미 지급된 크레딧은 유지합니다. 지연된 웹훅은 주문 생성 시점의 설정을 사용합니다. 가격 변경 결과가 불확실할 때는 재요청이 잠기므로 Polar 대시보드에서 실제 가격을 확인한 후 관리자 화면에서 검토를 완료하세요. 랜딩과 결제 화면은 실시간 가격 및 크레딧 조회 실패 시 이전 가격을 대신 표시하지 않습니다. 크레딧 충전 상품과 High 사용 한도는 이 화면에서 변경하지 않습니다.

기존 이력을 가져오거나 누락을 복구하려면, `POLAR_ENVIRONMENT`, `POLAR_ACCESS_TOKEN`, `NEXT_PUBLIC_SUPABASE_URL`, 서버 전용 `SB_SECRET_KEY` 또는 `SUPABASE_SERVICE_ROLE_KEY`를 실행 환경에 설정하고 `node scripts/sync-polar-billing-history.mjs --apply`를 실행하세요. 이 스크립트는 `.env.local`을 자동으로 읽지 않습니다. Polar 토큰에는 주문 및 환불 조회 권한이 필요하며, Sandbox와 Production 이력은 구분 저장됩니다. 동기화는 기존 크레딧을 지급하거나 환불을 실행하지 않습니다.

Upstash는 사용자별 분당 3회(슬라이딩 윈도)와 UTC 기준 하루 30회(고정 윈도)를 제한합니다. 두 제한 모두 실패한 생성 요청 시도도 집계하며, 실패 시 크레딧은 복구됩니다. Upstash 설정이 없거나 Redis에 연결할 수 없으면 생성 요청은 명시적으로 거부됩니다. DB는 크레딧 회계에만 사용되고 RPM/RPD 카운터를 저장하지 않습니다.

운영에서는 모든 값을 Vercel Project Settings의 Environment Variables에도 서버 전용으로 설정한 뒤 다시 배포합니다. Polar/Upstash 키, Supabase service role key, Replicate 토큰, R2 키를 `NEXT_PUBLIC_` 환경 변수로 만들거나 브라우저에 노출하지 마세요. 실제 결제 전 Sandbox에서 체크아웃, 갱신, 예약 변경, 구독 취소와 웹훅 동기화, 실패 생성, 환불 웹훅을 검증하세요.

## 이미지 생성 및 편집

`.env.local` 또는 배포 환경에 서버 전용 `REPLICATE_API_TOKEN`, Supabase 서버 전용 키, Upstash 및 Polar 환경 변수를 설정하세요. 로그인 후 Ideogram 4.6으로 새 이미지를 생성하거나 참조 이미지를 편집할 수 있습니다. 대시보드는 DB의 현재 크레딧 잔액과 1회 생성 비용을 별도로 표시하고, 생성 요청 후 잔액을 다시 확인합니다. 결과 1장은 비공개 R2 버킷에, 메타데이터는 Supabase에 저장합니다. Low는 1, Medium은 2, High는 5크레딧을 사용합니다. 크레딧은 FIFO로 차감되며, 구독 크레딧은 결제 주기 종료 시 만료되고 단품 크레딧은 이월됩니다. 실패한 생성은 예약 크레딧을 복구합니다. 성공 이미지 메타데이터 기록과 크레딧 확정은 하나의 DB 트랜잭션에서 처리합니다.

화면 비율은 `1:1`, `9:16`(기본값), `16:9` 중 선택합니다. 품질은 `low`(기본값), `medium`, `high` 중 선택합니다. Start와 Standard는 Low·Medium을, Premium과 Top-up은 High를 이용할 수 있으며 High는 각각 구독 주기 또는 Top-up 주문마다 최대 5회입니다. 개인 이미지는 소유권을 확인한 후 5분 동안 유효한 링크로 조회하며, 링크를 가진 사람은 만료 전까지 접근할 수 있습니다. 보관함에서 본인의 이미지를 영구 삭제할 수 있으며, 삭제하면 저장 파일과 DB 메타데이터가 제거됩니다. 파일은 삭제됐지만 DB 삭제에 실패한 경우 보관함에서 다시 삭제를 시도하세요. 기존 Supabase Storage 이미지도 조회·삭제할 수 있습니다. 운영 요청은 최대 5분까지 실행될 수 있으므로 Vercel 프로젝트의 함수 실행 시간 제한도 확인하세요.

편집 참조 이미지는 최대 10MB의 PNG, JPEG, WebP를 선택할 수 있습니다. 900KB 이하 파일은 그대로 전송하고, 큰 파일은 브라우저에서 비율을 유지하며 900KB 이하 WebP로 압축한 뒤 Replicate로 전송합니다. 압축 시 세부 사항이 손실될 수 있고 애니메이션 이미지는 정지 이미지로 변환됩니다. 얼굴 동일성이나 특정 영역의 보존은 보장되지 않습니다. 요청 실패나 연결 종료 후에도 작업이 진행되어 요금이 발생할 수 있으므로 재요청 전 Replicate에서 상태와 과금을 확인하세요.

## 화면

- `/` — 제품 랜딩 페이지
- `/dashboard` — 이미지 편집 및 생성 작업 화면
- `/gallery` — 개인 생성 이미지 조회·다운로드, 샘플 이미지 검색·필터·즐겨찾기
- `/billing` — Polar 구독·크레딧 상품, 잔액 및 결제 관리
- `/auth` — Google 및 카카오 소셜 로그인
- `/login` — `/auth`로 이동하는 이전 경로
- `/admin/login` — 별도 관리자 로그인
- `/admin` — 대시보드, 회원·결제·환불·요금제 관리

Google과 카카오 OAuth 제공자 자격 증명은 Supabase Auth 대시보드에서 설정하며 클라이언트 코드에는 두지 않습니다. 로그인과 신규 가입은 동일한 OAuth 흐름으로 처리됩니다.
