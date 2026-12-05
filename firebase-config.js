// 운영 주소에서는 같은 도메인의 Firebase 인증 경로를 사용합니다.
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyBk9C1P_gPQ1Hb2kaMg4TRvInVzOcX9FgE",
  authDomain: window.location.hostname === "haruplanner.vercel.app" ? "haruplanner.vercel.app" : "haru-99ebe.firebaseapp.com",
  projectId: "haru-99ebe",
  storageBucket: "haru-99ebe.firebasestorage.app",
  messagingSenderId: "212667844635",
  appId: "1:212667844635:web:01024fc2e1ab18cb2510be",
  pushPublicKey: "",
  kakaoProviderId: "oidc.kakao",
  profileRequiredFrom: "",
  adminPanel: window.location.hostname === "haruplanner.vercel.app",
  adminApi: "/api/management"
};
