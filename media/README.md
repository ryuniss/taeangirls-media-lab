# media/ — 전시 미디어 폴더

실제 학생 작품·영상은 **git에 커밋하지 않습니다** (`.gitignore`). 각 iMac에 직접 복사하세요.
현재 저장소에는 자동 생성된 **PLACEHOLDER 기준 이미지**만 있습니다 (학생 작품 아님).
파일이 없으면 화면에 "PLACEHOLDER" 라벨이 붙은 대체 화면이 나오고 전시 흐름은 계속 진행됩니다.

기본 경로 (`config/exhibition.json`에서 변경 가능):
```
media/
  left/
    reference/PLACEHOLDER_reference.png   ← 실제 기준 이미지(학생 그림 사진)로 교체. 여러 장 가능 (referenceImages 배열)
    individual.mp4                        ← 개별 영상 (H.264, 1920x1080 권장)
    anim/idle.mp4        (반복)            ← Blender 렌더 애니메이션
    anim/greeting.mp4    (1회)
    anim/detecting.mp4   (반복)
    anim/recognized.mp4  (1회)
    anim/waiting.mp4     (반복)
  center/ ... (동일)
  right/  ... (동일)
  finale/
    finale_left.mp4   finale_center.mp4   finale_right.mp4   ← scripts/split-finale.sh 로 생성 (각 1920x1080)
```
- 애니메이션은 MP4 대신 GLB도 가능: `"idle": { "type": "glb", "src": "media/left/anim/character.glb", "clip": "Idle", "loop": true }`
- 기준 이미지 팁: 전시장에서 실제 출력물을 정면으로 찍은 사진(긴 변 800~1500px)을 쓰면 인식률이 높습니다.
  무늬·대비가 많은 그림일수록 잘 인식됩니다. 단색/여백이 많은 그림은 인식이 어려울 수 있습니다.
- 영상 인코딩 권장: H.264 High, yuv420p, 30fps, `-movflags +faststart` (구형 Intel iMac 하드웨어 디코딩).
- 플레이스홀더 기준 이미지 재생성: `npm run placeholders`
