# 하루 (Haru) 실행과 배포

## 로컬에서 열기

프로젝트 폴더에서 `py -3 -m http.server 8765 --bind 127.0.0.1`을 실행하고 `http://127.0.0.1:8765/`를 연다. 실제 Google 로그인을 사용하려면 로컬 주소를 해당 Firebase 프로젝트의 승인된 도메인에 추가한다. 계정과 문자 인증을 개발 중에 확인할 때는 Firebase Authentication 및 Firestore 에뮬레이터를 사용한다.

## GitHub와 Vercel 배포

현재 배포 주소는 [하루 (Haru)](https://haruplanner.vercel.app/)다.

1. 하루 (Haru) 소스는 GitHub 리포지토리의 `main` 브랜치에 푸시한다. `dist/` 배포 결과물과 로컬 환경 설정은 Git에서 제외한다. [GitHub 리포지토리](https://github.com/txxhyxxng-creator/Haru)
2. Vercel에서 기존 프로젝트를 열고 **Settings → Git**에서 GitHub 리포지토리를 연결한다. 프로덕션 브랜치를 `main`으로 설정한다. `vercel.json`이 의존성 설치를 건너뛰고 정적 파일을 `dist/vercel`에 복사한다. [Vercel GitHub 연동 문서](https://vercel.com/docs/git/vercel-for-github)
3. Vercel에서 연결한 리포지토리의 `main`으로 배포를 확인한다. 이후 `main`에 변경을 푸시하면 기존 배포 주소가 갱신된다. 앱 소스가 바뀌면 `sw.js`의 `CACHE` 이름도 새 버전으로 올린다.

아이폰 사파리에서 배포 주소를 열고 **공유 → 홈 화면에 추가**를 선택한다.

## Google 로그인과 계정 저장

1. Firebase 프로젝트 `haru-99ebe`의 웹 앱 설정은 `firebase-config.js`에 있다. Firebase Authentication에서 Google 로그인을 켜고 Firestore 데이터베이스를 만든다.
2. 프로젝트 폴더에서 `firebase deploy --only firestore:rules --project haru-99ebe`를 실행한다. 규칙은 본인 계정의 데이터에만 접근을 허용한다. 현재 Firebase 프로젝트에 다른 앱의 규칙도 있다면 기존 규칙에 플래너 경로를 병합한 뒤 배포한다.
3. Firebase Authentication의 승인된 도메인에 `haruplanner.vercel.app`을 추가한다. Google OAuth 클라이언트의 승인된 리디렉션 URI에 `https://haruplanner.vercel.app/__/auth/handler`를 추가한다. `firebase-config.js`는 운영 주소를 `authDomain`으로 사용하고, `vercel.json`은 인증 경로를 `haru-99ebe.firebaseapp.com`으로 전달한다. [Firebase 리디렉션 로그인 가이드](https://firebase.google.com/docs/auth/web/redirect-best-practices) · [Vercel 프록시 문서](https://vercel.com/docs/routing/rewrites)
4. 사파리에서 설치한 앱을 열어 Google 로그인 후 돌아오는지 확인한다. Vercel에서 이 흐름이 막히면 같은 Firebase 프로젝트의 `haru-99ebe.firebaseapp.com`에 정적 앱을 Firebase Hosting으로 배포하고 해당 호스트를 `authDomain`으로 사용한다.

기기에서 처음 연결하는 계정에 저장 데이터가 있으면 계정의 상태를 불러온다. 여러 기기에서 수정할 때는 문서 전체의 최신 버전이 채택된다.

## 카카오 로그인과 문자 인증 활성화

1. 카카오디벨로퍼스에서 하루 앱의 **카카오 로그인**과 **OpenID Connect**를 켠다. REST API 키의 리디렉션 URI에 `https://haruplanner.vercel.app/__/auth/handler`를 추가한다. [카카오 로그인 설정](https://developers.kakao.com/docs/ko/kakaologin/prerequisite)
2. Firebase Authentication에서 OpenID Connect 제공자를 **Authorization Code Flow**로 추가한다. ID는 `oidc.kakao`, 발급자 주소는 `https://kauth.kakao.com`다. Client ID에는 카카오 REST API 키를, Client Secret에는 카카오 클라이언트 시크릿을 입력한다. 시크릿은 콘솔에 입력한다. [Firebase OIDC 연동](https://firebase.google.com/docs/auth/web/openid-connect)
3. Firebase Authentication 설정에서 로그인 제공자마다 별도 계정을 만들 수 있게 한다. Identity Platform 설정의 `signIn.allowDuplicateEmails`가 `true`인지 확인한다. Google과 카카오의 이메일 주소가 같아도 기록은 각각의 계정에 저장된다. [Identity Platform 계정 설정](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/Config)
4. Firebase 프로젝트에 Blaze 결제를 연결하고 Authentication에서 **전화번호** 제공자를 켠다. SMS 지역 정책은 대한민국(✓ `KR`)을 허용한다. 콘솔의 테스트 번호로 문자 등록, 다른 계정의 중복 번호 거절, 번호 변경을 검증한다. 실제 SMS 발송에는 요금이 적용된다. [Firebase 전화번호 인증](https://firebase.google.com/docs/auth/web/phone-auth) · [Firebase SMS 한도](https://firebase.google.com/docs/auth/limits)
5. 카카오 로그인과 문자 인증이 준비되면 `firebase-config.js`에서 `kakaoProviderId`를 `oidc.kakao`로, `profileRequiredFrom`을 출시 시각(ISO 8601 UTC)으로 설정한다. 그 시각 이후 가입자는 닉네임과 번호 인증을 완료해야 한다. 기존 계정은 설정에서 정보를 등록할 수 있다. 서비스 워커 캐시 버전을 올리고 Vercel에 배포한 뒤 아이폰 홈 화면 앱에서 두 로그인 방법을 확인한다.

## 생활 항목 알림

할 일과 루틴의 알림 시간은 계정에 저장된다. 카카오톡 알림톡 발송은 사업자등록 이후 연결한다.

### 기존 Web Push 구현

운영 설정의 `pushPublicKey`는 비어 있다. 아래 내용은 기존 Web Push 구현의 설정 기록이다.

아이폰은 iOS 16.4 이상에서 홈 화면에 설치된 웹앱에 Web Push를 지원한다. 발송에는 Firebase Blaze 프로젝트의 Cloud Functions와 Cloud Scheduler를 사용한다. 알림 시간은 알림을 켠 기기의 시간대를 기준으로 한다. 앱이 열려 있지 않아도 서버가 매분 예정된 항목을 확인하고, 이미 완료한 항목은 건너뛴다. [WebKit의 홈 화면 Web Push 안내](https://webkit.org/blog/13878/) · [Firebase 예약 함수](https://firebase.google.com/docs/functions/schedule-functions)

1. 프로젝트 폴더에서 `npm ci --prefix push-functions`를 실행한다. `npx --prefix push-functions web-push generate-vapid-keys --json`으로 공개 키와 비공개 키를 생성한다.
2. `firebase-config.js`의 `pushPublicKey`에 공개 키를 넣는다. `firebase functions:secrets:set PLANNER_VAPID --project PROJECT_ID`의 프롬프트에 아래 형태의 JSON 값을 한 줄로 입력한다. `uid`는 해당 Google 계정으로 처음 로그인한 뒤 Firebase Authentication의 사용자 목록에서 찾을 수 있다. 예약 함수는 이 계정에만 알림을 보낸다. 비공개 키는 Firebase Secret Manager에 보관한다. [Firebase Secret Manager 설정](https://firebase.google.com/docs/functions/config-env)

   ```json
   { "uid": "FIREBASE_USER_UID", "subject": "mailto:YOUR_EMAIL", "publicKey": "PUBLIC_KEY", "privateKey": "PRIVATE_KEY" }
   ```
3. `firebase deploy --only firestore:rules,functions:sendPlannerReminders --project PROJECT_ID`를 실행하고 공개 키를 반영한 변경을 `main`에 푸시한다.
4. 아이폰 홈 화면에서 플래너를 열고 Google 로그인 후 **설정 → 이 기기에서 알림 켜기**를 누른다. 할 일 또는 루틴을 추가하며 서로 다른 알림 시간을 지정하고, 앱을 닫은 상태에서 두 시간에 각각 알림이 오는지 확인한다.
