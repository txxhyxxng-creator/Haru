# 하루 (Haru) 실행과 배포

## 로컬에서 열기

프로젝트 폴더에서 `py -3 -m http.server 8765 --bind 127.0.0.1`을 실행하고 `http://127.0.0.1:8765/`를 연다. Firebase 설정이 비어 있으면 계획과 기록은 해당 브라우저에 저장된다. 서버를 처음 연 상태에서 페이지를 불러오면 이후 오프라인에서도 다시 열 수 있다.

## GitHub와 Vercel 배포

현재 배포 주소는 [하루 (Haru)](https://planner-opal-iota.vercel.app/)다.

1. 하루 (Haru) 소스는 GitHub 리포지토리의 `main` 브랜치에 푸시한다. `dist/` 배포 결과물과 로컬 환경 설정은 Git에서 제외한다. [GitHub 리포지토리](https://github.com/txxhyxxng-creator/Haru)
2. Vercel에서 기존 프로젝트를 열고 **Settings → Git**에서 GitHub 리포지토리를 연결한다. 프로덕션 브랜치를 `main`으로 설정한다. `vercel.json`이 의존성 설치를 건너뛰고 정적 파일을 `dist/vercel`에 복사한다. [Vercel GitHub 연동 문서](https://vercel.com/docs/git/vercel-for-github)
3. Vercel에서 연결한 리포지토리의 `main`으로 배포를 확인한다. 이후 `main`에 변경을 푸시하면 기존 배포 주소가 갱신된다. 앱 소스가 바뀌면 `sw.js`의 `CACHE` 이름도 새 버전으로 올린다.

아이폰 사파리에서 배포 주소를 열고 **공유 → 홈 화면에 추가**를 선택한다.

## Google 로그인과 계정 저장

1. Firebase 콘솔에서 웹 앱을 등록하고 `firebase-config.js`에 웹 앱 설정을 복사한다. Authentication에서 Google 로그인을 켜고 Firestore 데이터베이스를 만든다.
2. 프로젝트 폴더에서 `firebase deploy --only firestore:rules --project PROJECT_ID`를 실행한다. 규칙은 본인 계정의 데이터에만 접근을 허용한다. 현재 Firebase 프로젝트에 다른 앱의 규칙도 있다면 기존 규칙에 플래너 경로를 병합한 뒤 배포한다.
3. Firebase Authentication의 승인된 도메인에 `planner-opal-iota.vercel.app`을 추가한다. 사파리 홈 화면에서 리디렉션 로그인을 쓰려면 이 호스트를 `authDomain`으로 설정하고, Google OAuth 클라이언트의 승인된 리디렉션 URI에 `https://planner-opal-iota.vercel.app/__/auth/handler`를 추가한다. 리포지토리 루트의 `vercel.json`에 아래 `rewrites` 속성을 추가하고 `PROJECT_ID`를 바꾼 뒤 `main`에 푸시한다. [Firebase 리디렉션 로그인 가이드](https://firebase.google.com/docs/auth/web/redirect-best-practices) · [Vercel 프록시 문서](https://vercel.com/docs/routing/rewrites)

   ```json
   {
     "rewrites": [
       { "source": "/__/auth/:path*", "destination": "https://PROJECT_ID.firebaseapp.com/__/auth/:path*" }
     ]
   }
   ```

4. 사파리에서 설치한 앱을 열어 Google 로그인 후 돌아오는지 확인한다. Vercel에서 이 흐름이 막히면 같은 Firebase 프로젝트의 `PROJECT_ID.firebaseapp.com`에 정적 앱을 Firebase Hosting으로 배포하고 해당 호스트를 `authDomain`으로 사용한다. 이전 배포 주소에서 기기 저장을 사용했다면 설정 탭에서 백업을 내보낸 뒤 새 앱에서 가져온다.

기기에서 처음 연결하는 계정에 저장 데이터가 있으면 계정의 상태를 불러온다. 기기에서 작성한 내용이 필요하면 로그인 전에 백업한다. 여러 기기에서 수정할 때는 문서 전체의 최신 버전이 채택된다.

## 생활 항목 푸시 알림

아이폰은 iOS 16.4 이상에서 홈 화면에 설치된 웹앱에 Web Push를 지원한다. 발송에는 Firebase Blaze 프로젝트의 Cloud Functions와 Cloud Scheduler를 사용한다. 알림 시간은 알림을 켠 기기의 시간대를 기준으로 한다. 앱이 열려 있지 않아도 서버가 매분 예정된 항목을 확인하고, 이미 완료한 항목은 건너뛴다. [WebKit의 홈 화면 Web Push 안내](https://webkit.org/blog/13878/) · [Firebase 예약 함수](https://firebase.google.com/docs/functions/schedule-functions)

1. 프로젝트 폴더에서 `npm ci --prefix push-functions`를 실행한다. `npx --prefix push-functions web-push generate-vapid-keys --json`으로 공개 키와 비공개 키를 생성한다.
2. `firebase-config.js`의 `pushPublicKey`에 공개 키를 넣는다. `firebase functions:secrets:set PLANNER_VAPID --project PROJECT_ID`의 프롬프트에 아래 형태의 JSON 값을 한 줄로 입력한다. `uid`는 해당 Google 계정으로 처음 로그인한 뒤 Firebase Authentication의 사용자 목록에서 찾을 수 있다. 예약 함수는 이 계정에만 알림을 보낸다. 비공개 키는 Firebase Secret Manager에 보관한다. [Firebase Secret Manager 설정](https://firebase.google.com/docs/functions/config-env)

   ```json
   { "uid": "FIREBASE_USER_UID", "subject": "mailto:YOUR_EMAIL", "publicKey": "PUBLIC_KEY", "privateKey": "PRIVATE_KEY" }
   ```
3. `firebase deploy --only firestore:rules,functions:sendPlannerReminders --project PROJECT_ID`를 실행하고 공개 키를 반영한 변경을 `main`에 푸시한다.
4. 아이폰 홈 화면에서 플래너를 열고 Google 로그인 후 **설정 → 이 기기에서 알림 켜기**를 누른다. 할 일 또는 루틴을 추가하며 서로 다른 알림 시간을 지정하고, 앱을 닫은 상태에서 두 시간에 각각 알림이 오는지 확인한다.
