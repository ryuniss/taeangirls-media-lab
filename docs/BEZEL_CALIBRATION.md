# 베젤 보정 가이드 (Bezel calibration)

세 대의 iMac 화면 사이에는 베젤(테두리)과 간격이 있습니다. 피날레 영상의 선이나 움직임이
화면 경계를 자연스럽게 넘어가게 하려면 **베젤 폭만큼의 픽셀을 "보이지 않는 영역"으로** 렌더링하고
잘라내야 합니다.

## 1. 측정
1. 세 iMac을 실제 전시 위치에 배치하고 높이·각도를 맞춥니다 (화면 하단이 일직선이 되도록 수평계 사용).
2. 각 iMac에서 보정 패턴을 엽니다:
   - `http://localhost:8081/station/calibrate.html?role=left`
   - `http://localhost:8081/station/calibrate.html?role=center`
   - `http://localhost:8081/station/calibrate.html?role=right`
   (`F11`/전체화면 또는 키오스크 모드)
3. 세 화면 모두에서 `→` 키(Shift+→ = 10px)로 같은 `bezel` 값을 올리며, 대각선과 파란 원이
   **화면 사이 틈을 건너 하나의 직선/원으로 이어져 보일 때**까지 조정합니다.
   세 화면의 값은 반드시 같아야 합니다.
4. 대략적 계산 방법: `bezel_px ≈ (화면 사이 실제 간격 mm) × (1920 / 화면 가로 폭 mm)`.
   예) 21.5" iMac 화면 가로 ≈ 476 mm, 양쪽 베젤+간격 합 ≈ 30 mm → `30 × 1920/476 ≈ 121 px`.

## 2. 렌더링 (Blender)
- 보정 **없음**: 출력 해상도 `5760 × 1080`.
- 보정 **있음**: 출력 해상도 `(5760 + 2 × bezel) × 1080`. 예) bezel=120 → `6000 × 1080`.
  카메라 화각(센서 폭)도 같은 비율로 넓혀, 화면 사이 숨는 영역에도 장면이 이어지도록 합니다.

## 3. 분할
```bash
scripts/split-finale.sh renders/finale_master.mp4 120   # 두 번째 인자 = bezel px
```
스크립트는 x = 0, 1920+B, 2×(1920+B) 위치에서 1920×1080을 잘라 `media/finale/finale_{left,center,right}.mp4`를 만듭니다.
가운데 세그먼트에만 오디오가 포함됩니다 (기본 설정: `finale.audioRoles = ["center"]`).

## 4. 확인
`scripts/make-placeholder-media.sh`로 만든 테스트 피날레(움직이는 노란 막대 + 타임코드)를 재생해
막대가 화면 경계를 넘을 때 끊김/점프가 없는지, 세 화면의 타임코드가 같은지 확인합니다.
관리자 화면(`/admin/`)의 "드리프트" 값이 ±30 ms 안쪽이면 정상입니다.

> ⚠️ 실제 iMac 하드웨어에서의 보정 값과 동기 정밀도는 이 저장소의 자동 테스트로 검증되지 않았습니다.
> `docs/HARDWARE_UNTESTED.md` 참고.
