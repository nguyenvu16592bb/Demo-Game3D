# 12 clip mocap thật — CMU Motion Capture Database (BVH)

Tải ngày 2026-11-29 từ GitHub mirror `una-dinosauria/cmu-mocap` (bản BVH của
kho CMU Graphics Lab, mocap.cs.cmu.edu). 12 clip = 12 trạng thái cơ bản của
gói Basic States trong Demo-Game3D (thay cho 12 clip procedural).

| # | Trạng thái | File | Nhãn gốc CMU | Khớp | Khung | Thời lượng |
|---|-----------|------|--------------|------|-------|-----------|
| 1 | Idle | 140_06.bvh | Idle | 31 | 3563 | 29.69s |
| 2 | Walk | 02_01.bvh | walk | 31 | 344 | 2.87s |
| 3 | Run | 09_01.bvh | run | 31 | 149 | 1.24s |
| 4 | Jump | 13_11.bvh | forward jump | 31 | 416 | 3.47s |
| 5 | Wave | 111_37.bvh | Wave | 31 | 325 | 2.71s |
| 6 | Bow | 111_02.bvh | Bow | 31 | 424 | 3.53s |
| 7 | Attack | 02_05.bvh | punch/strike | 31 | 1855 | 15.46s |
| 8 | Slash | 02_07.bvh | swordplay | 31 | 2252 | 18.77s |
| 9 | Thrust | 135_09.bvh | Oiduki | 31 | 2151 | 17.92s |
| 10 | Jab | 144_13.bvh | Left_Punch_Sequence001 | 31 | 1947 | 16.22s |
| 11 | Cross | 144_20.bvh | Punch_Sequence | 31 | 2271 | 18.92s |
| 12 | Combo | 143_23.bvh | Punching | 31 | 815 | 6.79s |

Tất cả 120 fps, bộ xương CMU 31 khớp, đã kiểm tra: HIERARCHY + MOTION hợp lệ.
Tổng 12 file = 12.5 MB.

## Lưu ý
- Đây là các take mocap thô (chưa cắt): một số clip dài vì chứa nhiều lần lặp
  hoặc đứng yên đầu/cuối (vd Idle 29.69s, Slash 18.77s). Cắt/loop bằng trình
  sửa clip của Demo-Game3D (Nhập mocap → sửa clip: trim/loop) hoặc trong Blender.
- Không có chuyển động ngón tay (CMU không ghi ngón tay).
- Dùng được: nhập BVH vào Demo-Game3D (nút "Nhập mocap"), hoặc Blender
  (File → Import → Motion Capture (.bvh)) rồi xuất FBX.

## Giấy phép
CMU: "The motion capture data may be copied, modified, or redistributed
without permission... You may include this data in commercially-sold products,
but you may not resell this data directly, even in converted form."
(mocap.cs.cmu.edu/faqs.php). Ghi công khi dùng: "The data used in this project
was obtained from mocap.cs.cmu.edu. The database was created with funding
from NSF EIA-0196217." Bản chuyển BVH của cgspeed không thêm giới hạn.
