# 전시 설치 안내 (한국어 · 단계별 체크리스트)

이 문서는 설치 당일 순서대로 따라 하기 위한 요약본입니다.
자세한 설명·호환성 표·문제 해결은 [`INSTALL_macOS.md`](INSTALL_macOS.md),
베젤 보정은 [`BEZEL_CALIBRATION.md`](BEZEL_CALIBRATION.md),
현장에서 반드시 확인해야 할 미검증 항목은 [`HARDWARE_UNTESTED.md`](HARDWARE_UNTESTED.md)를 보세요.

---

## A. 사전 준비 (인터넷이 되는 곳에서, 1회)

- [ ] 세 iMac의 macOS 버전 확인 ( → 이 Mac에 관하여).
      버전에 맞는 Node.js LTS를 설치합니다.
      - macOS 11 이상: Node 20 또는 22
      - macOS 10.15: Node 18
      - macOS 10.13–10.14: Node 16 (전시 실행만 가능, `npm test`는 Node 18 이상 필요)
- [ ] Google Chrome 설치 (구형 macOS는 설치 가능한 마지막 버전).
- [ ] 이 프로젝트 폴더를 각 iMac의 같은 위치에 복사 (예: `~/MediaLab`).
- [ ] 터미널에서 의존성 설치 및 테스트:
  ```bash
  cd ~/MediaLab
  npm install
  npm test        # 모두 pass 인지 확인 (Node 18 이상)
  ```
  인터넷이 없는 iMac은 `npm install`을 마친 다른 iMac의 `node_modules` 폴더를 통째로 복사해도 됩니다.
- [ ] (선택) 리허설용 표시 영상 만들기: `brew install ffmpeg` 후 `bash scripts/make-placeholder-media.sh`

> 설치가 끝나면 인터넷이 필요 없습니다. 전시 중에는 외부 API를 호출하지 않으며,
> 카메라 영상은 그 iMac의 브라우저 안에서만 처리되고 저장·전송되지 않습니다.

## B. 실행 파일 권한 (zip/USB로 복사한 경우 꼭 확인)

압축 파일이나 USB로 복사하면 실행 권한이 사라지거나 macOS가 "확인되지 않은 개발자" 경고로 막을 수 있습니다.
```bash
cd ~/MediaLab
chmod +x scripts/macos/*.command scripts/*.sh
xattr -dr com.apple.quarantine ~/MediaLab     # 인터넷에서 받은 파일 격리 속성 제거
```
그래도 막히면 Finder에서 `start-station.command`를 **우클릭 → 열기 → 열기**를 한 번 해 주세요.

## C. 미디어 배치 (각 iMac)

- [ ] 학생 작품 사진과 영상을 [`media/README.md`](../media/README.md)의 경로에 복사합니다.
      (실제 학생 자료는 git에 올리지 않습니다.)
- [ ] `PLACEHOLDER_reference.png` 대신 **전시장에 걸린 실제 출력물을 정면에서 찍은 사진**을 기준 이미지로 지정합니다
      (`config/exhibition.json` → `stations.<역할>.referenceImages`).
- [ ] 피날레: 5760×1080 마스터를 3개로 분할합니다.
  ```bash
  bash scripts/split-finale.sh finale_master.mp4      # → media/finale/finale_left|center|right.mp4
  ```
  세 파일을 **세 iMac 모두**의 `media/finale/`에 복사합니다. 베젤 보정은 `BEZEL_CALIBRATION.md` 참고.
- [ ] 누락 확인:
  ```bash
  npm run check-media
  ```
  `MISSING`이 남아 있으면 그 자리에 "PLACEHOLDER" 화면이 나옵니다 (전시 흐름은 멈추지 않음).

## D. 네트워크

- [ ] 세 iMac을 같은 공유기/스위치에 **유선 LAN**으로 연결.
- [ ] 가운데 iMac(코디네이터)의 IP를 **수동(고정)**으로 설정. 예: `192.168.0.10`
- [ ] 세 iMac 모두 시스템 설정 → 일반 → 날짜 및 시간 → **자동으로 설정** 켜기.
- [ ] 처음 실행 시 방화벽 창이 뜨면 node의 들어오는 연결을 **허용**.

## E. 역할 지정 및 실행

- [ ] 각 iMac에서 `scripts/macos/start-station.command`를 텍스트 편집기로 열고 상단 두 줄을 수정:
  ```bash
  ROLE="${STATION_ROLE:-left}"                              # 왼쪽 left / 가운데 center / 오른쪽 right
  COORDINATOR="${COORDINATOR_URL:-ws://192.168.0.10:8080}"  # 가운데 iMac IP
  ```
  가운데 iMac(`center`)은 코디네이터도 자동으로 함께 실행합니다.
- [ ] Finder에서 `start-station.command` 더블클릭 → Chrome 전체화면(키오스크)으로 스테이션 화면이 열립니다.
- [ ] 처음 한 번 카메라 권한 **허용** (Chrome + macOS 개인정보 보호 → 카메라).
- [ ] 부팅 시 자동 실행: 시스템 설정 → 일반 → 로그인 항목에 `start-station.command` 추가.
- [ ] 에너지 절약(디스플레이 끄기/잠자기)은 **안 함**으로 설정 (스크립트도 `caffeinate`로 화면을 켜 둡니다).

## F. 리허설 점검 (개막 전 필수)

관리자 화면: 아무 iMac의 Chrome에서 `http://192.168.0.10:8080/admin/`

- [ ] 관리자 화면에서 세 스테이션 모두 **연결됨**, 카메라 **on**, 인식기 **ready**.
- [ ] 실제 작품을 카메라 앞에 두고 각 스테이션이 인식되는지 확인 (`D` 키로 디버그 패널, `inl` 값 확인).
      다른 스테이션의 작품으로는 인식되지 않는지도 확인.
- [ ] 관리자 "전체 테스트 인식" → 개별 영상 → 피날레가 세 화면에서 동시에 시작되는지 확인.
- [ ] 관리자 화면의 드리프트 값이 ±30 ms 안쪽인지 확인. 스마트폰 슬로모션으로 세 화면을 촬영해 보면 정확합니다.
- [ ] 피날레 소리가 **가운데 iMac에서만** 나오는지 확인.
- [ ] 피날레가 끝나면 세 스테이션이 자동으로 대기 화면으로 돌아오는지 확인.
- [ ] 한 대의 LAN 케이블을 뽑았다가 다시 꽂아 자동 재연결되는지 확인.
- [ ] 세 iMac을 모두 껐다 켜서 자동 실행되는지 확인.

## G. 운영 중 단축키 / 비상 조치

| 동작 | 방법 |
|---|---|
| 테스트 인식 | 스테이션에서 `T`, 또는 관리자 화면 버튼 |
| 개별 영상 건너뛰기 | `S` |
| 디버그 패널 | `D` |
| 전체 리셋 | 관리자 화면 "전체 리셋" |
| 피날레 강제 시작 | 관리자 화면 "피날레 강제 시작" |
| 화면이 멈춤 | 관리자 화면 "스테이션 브라우저 새로고침", 그래도 안 되면 `scripts/macos/stop-all.command` 후 다시 `start-station.command` |
| "화면을 한 번 눌러 주세요" 표시 | 소리 자동재생이 막힌 상태. 화면을 한 번 클릭 (영상은 음소거로 계속 진행 중) |

로그 파일: `~/MediaLab/logs/` (`coordinator.log`, `station-<역할>.log`)
