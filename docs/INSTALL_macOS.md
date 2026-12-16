# macOS 설치 및 실행 가이드 (iMac 3대)

> 설치 당일에는 단계별 체크리스트 [`SETUP_KO.md`](SETUP_KO.md)를 먼저 보세요.
> zip/USB로 복사했다면 `chmod +x scripts/macos/*.command scripts/*.sh` 및
> `xattr -dr com.apple.quarantine <폴더>`가 필요할 수 있습니다.

## 0. 구성 개요
```
 [왼쪽 iMac]            [가운데 iMac]                    [오른쪽 iMac]
 station(left)   ←LAN→  coordinator :8080 + station(center) ←LAN→  station(right)
 Chrome → localhost:8081  Chrome → localhost:8081              Chrome → localhost:8081
```
- **코디네이터**(Node.js + WebSocket)는 한 대(보통 가운데 iMac)에서 실행합니다.
- **스테이션 서버**는 세 대 모두에서 실행하며, 그 iMac의 브라우저에만 화면·미디어를 제공합니다 (`127.0.0.1`에만 바인딩).
- 카메라 영상은 브라우저 안(Web Worker, OpenCV.js)에서만 처리되며 **어디에도 업로드되지 않습니다.**
- 설치 이후에는 **인터넷이 필요 없습니다**. 전시 중 외부 API 호출이 없습니다.

## 1. 호환성 (구형 Intel iMac 포함)
| macOS | Node.js | 브라우저 | 비고 |
|---|---|---|---|
| 11 Big Sur 이상 | 20 LTS 또는 22 LTS | Chrome 최신 | 권장 |
| 10.15 Catalina | **18 LTS** (마지막 지원) | Chrome 128 이하 (자동 업데이트 중단됨) | 동작 예상 |
| 10.13–10.14 | **16 LTS** | Chrome 116 이하 | 전시 실행은 가능할 것으로 예상, `npm test`는 Node 18+ 필요 |
- 서버 코드는 Node 16 이상에서 동작하도록 작성되었습니다 (자동 테스트 실행은 Node 18+의 `node:test` 필요).
- 브라우저는 **Google Chrome 권장** (키오스크 모드 + 자동재생 플래그). Safari도 동작하지만 소리 자동재생에 클릭 한 번이 필요할 수 있습니다.
- 구형 Intel iMac은 1080p H.264 영상을 하드웨어 디코딩합니다. **HEVC/ProRes/4K 영상은 사용하지 마세요.**
- 각 iMac 디스플레이 해상도를 **1920×1080** (또는 같은 16:9 비율)으로 설정하는 것을 권장합니다.

## 2. 설치 (인터넷이 되는 곳에서 한 번)
1. Node.js 설치: <https://nodejs.org> 에서 위 표에 맞는 LTS `.pkg` 설치 (또는 Homebrew `brew install node@20`).
2. Google Chrome 설치.
3. 이 폴더를 각 iMac에 복사 (예: `~/MediaLab`).
4. 터미널에서:
   ```bash
   cd ~/MediaLab
   npm install          # ws, OpenCV.js, three.js 를 node_modules 에 로컬 설치
   npm test             # (Node 18+) 자동 테스트
   ```
   인터넷이 없는 iMac에는 `npm install`을 한 iMac의 `node_modules` 폴더째로 복사해도 됩니다 (순수 JS/WASM, 네이티브 모듈 없음).
5. (선택) 리허설용 표시 영상 생성: `brew install ffmpeg` 후 `scripts/make-placeholder-media.sh`.

## 3. 미디어 배치
`media/README.md`를 참고해 각 iMac의 `media/` 폴더에 실제 파일을 복사합니다. 파일 이름/경로를 바꾸려면 `config/exhibition.json`을 수정하세요.
```bash
npm run check-media     # 누락 파일 확인 (누락 시 화면에 PLACEHOLDER 표시)
```

## 4. 네트워크
1. 세 iMac을 같은 공유기/스위치에 연결 (유선 LAN 권장, Wi-Fi 절전 문제 회피).
2. 코디네이터 iMac의 IP를 **고정**합니다 (시스템 설정 → 네트워크 → 세부사항 → TCP/IP → 수동). 예: `192.168.0.10`.
3. macOS 방화벽이 켜져 있으면 처음 실행 시 "node가 들어오는 연결을 허용"을 **허용**하세요.
4. 다른 iMac에서 `http://192.168.0.10:8080/admin/` 이 열리면 연결 OK.

## 5. 실행
### 방법 A — 자동 실행 스크립트 (권장)
`scripts/macos/start-station.command` 상단의 값을 iMac마다 수정합니다:
```bash
ROLE=left                              # left / center / right
COORDINATOR=ws://192.168.0.10:8080     # 코디네이터 iMac IP
```
- 가운데 iMac(`ROLE=center`)은 코디네이터도 자동으로 함께 실행합니다.
- Finder에서 더블클릭하면 서버 실행 → Chrome 키오스크 모드로 스테이션 화면이 열립니다. 서버가 종료되면 자동 재시작됩니다.
- 부팅 시 자동 실행: 시스템 설정 → 일반 → 로그인 항목 → `start-station.command` 추가.
- 처음 한 번은 Chrome이 **카메라 권한**을 묻습니다 → "허용" (localhost 기준으로 기억됨).
  macOS 10.14 이상은 시스템 설정 → 개인정보 보호 → 카메라 에서 Chrome 허용도 필요합니다.
- 종료: `scripts/macos/stop-all.command` 또는 키오스크에서 `⌘Q`.

### 방법 B — 수동 실행
```bash
# 가운데 iMac (코디네이터)
node src/coordinator/server.js                 # :8080  (관리자 화면 /admin/)
# 각 iMac
node src/station/server.js --role left --coordinator ws://192.168.0.10:8080
# 브라우저: http://localhost:8081/        (디버그: http://localhost:8081/?debug=1)
```
- `config/local.json` (git 제외)에 iMac별 설정을 덮어쓸 수 있습니다. 예: `{ "stations": { "left": { "cameraDeviceId": "..." } } }`
- 한 대로 리허설: `npm run dev` → `localhost:8081~8083` 세 창 + `localhost:8080/admin/`.

## 6. 운영
- **관리자 화면**: `http://<코디네이터IP>:8080/admin/` — 전체 리셋, 스테이션별/전체 테스트 인식, 피날레 강제 시작,
  스테이션 브라우저 새로고침, 연결·카메라·인식·재생·드리프트 상태, 누락 미디어, 로그.
- **스테이션 키보드**: `T` 테스트 인식 · `S` 개별 영상 건너뛰기 · `D` 디버그 패널 · `F` 전체화면.
- **흐름**: 대기(idle) → 사람이 다가오면 인사(greeting) → 그림 감지(detecting) → 인식(recognized) → 개별 영상 →
  대기(waiting) → 세 스테이션 모두 완료 시 피날레 세그먼트 프리로드 → 준비 응답 수집 → 공통 시작 시각 예약 →
  동기 재생 (드리프트는 재생 속도 ±5% 이내로 부드럽게 보정, 0.5초 이상 차이는 탐색) → 종료 후 전체 리셋.
- **피날레 소리**: 기본은 가운데 iMac만 출력 (`config/exhibition.json` → `finale.audioRoles`).
- 소리 자동재생이 막히면 화면에 "화면을 한 번 눌러 주세요"가 표시됩니다 (영상은 음소거 상태로 계속 진행).

## 7. 문제 해결
| 증상 | 확인 |
|---|---|
| 화면 우측 상단 "연결 끊김" | 코디네이터 실행 여부, IP, 방화벽, LAN 케이블. 자동 재연결됩니다. |
| "카메라 권한이 거부되었습니다" | Chrome 사이트 설정(localhost) 및 macOS 개인정보 보호 → 카메라 |
| "카메라를 찾을 수 없습니다" | USB 웹캠 연결, 다른 앱(Zoom, FaceTime)이 사용 중인지 |
| 인식이 잘 안 됨 | 디버그(`D`)의 `inl`(inlier) 수 확인, 조명/반사 줄이기, `recognition.minInliers` 낮추기, 기준 이미지를 실제 출력물 사진으로 교체 |
| 오인식 | `minInliers`, `requiredConsecutiveFrames` 올리기 |
| 피날레가 어긋남 | 관리자 화면의 시계 오프셋/RTT/드리프트, 유선 LAN 사용, macOS 자동 시간 동기 켜기 |
| PLACEHOLDER 화면 | `npm run check-media` 로 누락 파일 확인 |
