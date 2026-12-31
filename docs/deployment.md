# 하루 (Haru) 실행과 배포

## 로컬에서 열기

프로젝트 폴더에서 `py -3 -m http.server 8765 --bind 127.0.0.1`을 실행하고 `http://127.0.0.1:8765/`를 연다. 실제 Google 로그인을 사용하려면 로컬 주소를 해당 Firebase 프로젝트의 승인된 도메인에 추가한다. 계정과 문자 인증을 개발 중에 확인할 때는 Firebase Authentication 및 Firestore 에뮬레이터를 사용한다.

## GitHub와 Vercel 배포

현재 배포 주소는 [하루 (Haru)](https://haruplanner.vercel.app/)다.

1. 하루 (Haru) 소스는 GitHub 리포지토리의 `main` 브랜치에 푸시한다. `dist/` 배포 결과물과 로컬 환경 설정은 Git에서 제외한다. [GitHub 리포지토리](https://github.com/txxhyxxng-creator/Haru)
2. Vercel에서 기존 프로젝트를 열고 **Settings → Git**에서 GitHub 리포지토리를 연결한다. 프로덕션 브랜치를 `main`으로 설정한다. `vercel.json`의 빌드는 API 의존성을 설치하고 정적 파일을 `dist/vercel`에 복사한다. [Vercel GitHub 연동 문서](https://vercel.com/docs/git/vercel-for-github)
3. Vercel에서 연결한 리포지토리의 `main`으로 배포를 확인한다. 이후 `main`에 변경을 푸시하면 기존 배포 주소가 갱신된다. 앱 소스가 바뀌면 `sw.js`의 `CACHE` 이름도 새 버전으로 올린다.

아이폰 사파리에서 배포 주소를 열고 **공유 → 홈 화면에 추가**를 선택한다.

## 관리자 패널 배포

`/admin`은 하루 로그인 세션을 사용한다. 운영 API는 Vercel의 `/api/management`에서 실행한다. Google Cloud의 `haru-vercel` 워크로드 ID 풀은 `bar-tail/haru_planner` 프로덕션 배포에 대해 Firebase Authentication 조회와 Firestore 작업을 허용한다. 팀이나 프로젝트 식별자가 바뀌면 Google Cloud 프로바이더 조건, IAM 바인딩, `api/management.js`의 발급자 설정을 갱신한다. [Vercel과 Google Cloud 연동](https://vercel.com/docs/oidc/gcp)

Firebase Authentication에서 승인한 계정의 UID에 `haruAdmin: true` 커스텀 클레임을 설정한다. Google과 카카오가 같은 이메일을 사용해도 로그인 제공자를 확인한 후 UID를 선택한다. 관리자 API는 요청마다 Firebase ID 토큰과 계정의 현재 관리자 권한을 확인한다. [Firebase 관리자 권한 문서](https://firebase.google.com/docs/auth/admin/custom-claims)

관리자 기능을 배포하기 전에 `firebase deploy --only firestore:rules --project haru-99ebe`로 `adminSchedule` 접근 규칙을 적용한다. 배정하거나 관리자가 수정한 일정은 회원 문서 아래의 `adminSchedule`에 저장되고, 일반 일정과 함께 화면에 표시된다. 공지와 관리자 변경 이력은 운영 API가 조회한다.

## Google 로그인과 계정 저장

1. Firebase 프로젝트 `haru-99ebe`의 웹 앱 설정은 `firebase-config.js`에 있다. Firebase Authentication에서 Google 로그인을 켜고 Firestore 데이터베이스를 만든다.
2. 프로젝트 폴더에서 `firebase deploy --only firestore:rules --project haru-99ebe`를 실행한다. 규칙은 본인 계정의 데이터에만 접근을 허용한다. 현재 Firebase 프로젝트에 다른 앱의 규칙도 있다면 기존 규칙에 플래너 경로를 병합한 뒤 배포한다.
3. Firebase Authentication의 승인된 도메인에 `haruplanner.vercel.app`을 추가한다. Google OAuth 클라이언트의 승인된 리디렉션 URI에 `https://haruplanner.vercel.app/__/auth/handler`를 추가한다. `firebase-config.js`는 운영 주소를 `authDomain`으로 사용하고, `vercel.json`은 인증 경로를 `haru-99ebe.firebaseapp.com`으로 전달한다. [Firebase 리디렉션 로그인 가이드](https://firebase.google.com/docs/auth/web/redirect-best-practices) · [Vercel 프록시 문서](https://vercel.com/docs/routing/rewrites)
4. 사파리에서 설치한 앱을 열어 Google 로그인 후 돌아오는지 확인한다. Vercel에서 이 흐름이 막히면 같은 Firebase 프로젝트의 `haru-99ebe.firebaseapp.com`에 정적 앱을 Firebase Hosting으로 배포하고 해당 호스트를 `authDomain`으로 사용한다.

기기에서 처음 연결하는 계정에 저장 데이터가 있으면 계정의 상태를 불러온다. 여러 기기에서 수정할 때는 문서 전체의 최신 버전이 채택된다.

회원 탈퇴 기능을 배포할 때는 최신 Firestore 규칙을 먼저 적용한다. 탈퇴하면 본인 확인 후 카카오 연결과 해당 계정의 플래너 기록, 알림 기기 등록, Firebase 인증 계정을 삭제한다. 삭제된 기록이 다른 기기에서 다시 올라오지 않도록 Firestore에 탈퇴 표시를 남긴다.

## 카카오 로그인 활성화

1. 카카오디벨로퍼스에서 하루 앱의 **카카오 로그인**과 **OpenID Connect**를 켠다. REST API 키의 리디렉션 URI에 `https://haruplanner.vercel.app/__/auth/handler`를 추가한다. [카카오 로그인 설정](https://developers.kakao.com/docs/ko/kakaologin/prerequisite)
2. Firebase Authentication에서 OpenID Connect 제공자를 **Authorization Code Flow**로 추가한다. ID는 `oidc.kakao`, 발급자 주소는 `https://kauth.kakao.com`다. Client ID에는 카카오 REST API 키를, Client Secret에는 카카오 클라이언트 시크릿을 입력한다. 시크릿은 콘솔에 입력한다. [Firebase OIDC 연동](https://firebase.google.com/docs/auth/web/openid-connect)
3. Firebase Authentication 설정에서 로그인 제공자마다 별도 계정을 만들 수 있게 한다. Identity Platform 설정의 `signIn.allowDuplicateEmails`가 `true`인지 확인한다. Google과 카카오의 이메일 주소가 같아도 기록은 각각의 계정에 저장된다. [Identity Platform 계정 설정](https://docs.cloud.google.com/identity-platform/docs/reference/rest/v2/Config)
4. 카카오 제공자가 준비되면 `firebase-config.js`에서 `kakaoProviderId`를 `oidc.kakao`로 설정한다. 처음 카카오로 로그인하면 닉네임을 등록한다. 서비스 워커 캐시 버전을 올려 Vercel에 배포한 뒤 아이폰 홈 화면 앱에서 두 로그인 방법과 계정별 기록을 확인한다.

휴대폰 인증은 아래 SOLAPI 설정을 적용하면 설정 탭에서 이용할 수 있다.

## 카카오톡 알림톡

학습 계획, 생활 계획과 루틴에서 알림 시간을 선택하면 인증한 번호로 알림톡을 보낸다. 관리자가 새 항목을 추가하며 등록 알림톡 보내기를 켜면 등록 안내를 한 번 보낸다. 두 알림 모두 회원의 수신 설정을 적용한다. 기간 계획의 예약 알림은 시작일에 보내고, 루틴의 예약 알림은 각 반복일에 보낸다.

### SOLAPI 심사용 문구

아래 변수 이름을 포함한 템플릿 세 건을 카카오 비즈니스 채널에서 심사받는다. [SOLAPI 알림톡 템플릿 안내](https://solapi.com/kakao-ata-guide)

**하루 휴대폰 인증번호 안내**

```text
[하루] 휴대폰 인증번호 안내

■ 인증번호 [#{인증번호}]

하루에서 5분 안에 입력해 주세요.
인증번호는 다른 사람과 공유하지 마세요.
```

**하루 관리자 일정 등록 안내**

```text
[하루] 관리자 일정 등록 안내

#{관리자닉네임}님이 새 일정을 등록했어요.

■ 일정명 #{계획명}
■ 구분 #{계획종류}
■ 일정 #{일정}

하루 캘린더에서 확인해 주세요.
```

**하루 일정 알림**

```text
[하루] 일정 알림

하루에서 설정한 알림 시간이에요.

■ 일정명 #{계획명}
■ 일시 #{일정} #{시간}

하루 캘린더에서 확인해 주세요.
```

### 운영 연결

알림톡은 Vercel 서버에서 발송한다. Firestore에 변경 항목과 발송 대기열을 저장하므로 Firebase Spark에서도 동작한다. 매분 호출되는 서버는 취소하거나 완료한 일정을 걸러내고 만료된 발송 기록을 주기적으로 삭제한다.

1. 템플릿 승인 후 SOLAPI의 채널 ID와 템플릿 ID를 확인한다. API Key에는 알림톡 발송 권한(`message:send-ata`)을 지정한다. [SOLAPI 권한 가이드](https://solapi.com/developers/api/authority?q=tb)
2. Vercel 프로젝트의 **Settings → Environment Variables → Production → Secret**에서 `PLANNER_SOLAPI`를 만든다. 예제 값을 실제 값으로 바꾼다. `requiredFrom`은 신규 가입 시 번호 인증을 요구하기 시작할 시각이다. [Vercel 환경 변수 설정](https://vercel.com/docs/environment-variables/managing-environment-variables)

   ```json
   {
     "apiKey": "SOLAPI_API_KEY",
     "apiSecret": "SOLAPI_API_SECRET",
     "pfId": "SOLAPI_CHANNEL_ID",
     "verificationTemplateId": "APPROVED_VERIFICATION_ID",
     "assignmentTemplateId": "APPROVED_ASSIGNMENT_ID",
     "reminderTemplateId": "APPROVED_REMINDER_ID",
     "requiredFrom": "ACTIVATION_TIMESTAMP_ISO_8601"
   }
   ```

3. `node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"`로 예약 호출용 비밀값을 생성한다. Vercel Production Secret `HARU_ALIMTALK_CRON_SECRET`에 입력한다.
4. `firebase deploy --only firestore:rules --project haru-99ebe`로 변경 항목을 기록할 수 있게 한 뒤 Vercel 프로덕션을 다시 배포한다.
5. cron-job.org에 매분 실행되는 `POST https://haruplanner.vercel.app/api/alimtalk-cron` 작업을 만든다. 사용자 지정 헤더 `Authorization` 값에는 `Bearer ` 뒤에 3단계에서 생성한 비밀값을 붙인다. 성공 응답은 `204`다. [cron-job.org 실행 주기 및 사용자 지정 헤더](https://cron-job.org/en/faq/)
6. 본인 번호에서 인증번호, 관리자 등록 안내, 일정 알림을 확인한다. 알림 시각은 한국 시간이며 호출 시각과 메시지 처리 상황에 따라 도착 시각이 달라질 수 있다.

템플릿을 교체할 때는 Vercel Production의 `PLANNER_SOLAPI_TEMPLATES`에 승인된 템플릿 설정을 넣고 재배포한다. `verification`, `assignment`, `reminder` 아래에 `id`를 지정한다. 강조표기형이면 `title`에 승인된 강조 문구를 입력하고, 본문 변수 목록이 바뀌면 `bodyVariables`에 승인된 변수명만 포함한다. 고정 버튼 주소는 승인본에 저장된 값을 사용한다. `https://#{button-url-01}`처럼 버튼 주소에 변수가 있으면 `linkVariables`에 `{"#{button-url-01}":"haruplanner.vercel.app"}` 형태로 지정한다. SOLAPI 키와 신규 가입 인증 적용 시각은 `PLANNER_SOLAPI`에서 읽는다.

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
