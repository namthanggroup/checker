/**
 * Quy định mức chênh lệch kilomet cho phép giữa cuốc xe App (App KH, VNPAY, Xanh SM)
 * và Cuốc xe đồng hồ (thô):
 * Dựa trên Distance (km trên app) gọi tắt là x:
 * - Nếu x <= 5: cho phép 0.5 km
 * - Nếu x < 20: cho phép 1.0 km
 * - Nếu x >= 20: cho phép x * 7% (tức x * 0.07, làm tròn 2 chữ số thập phân)
 */

export interface MucChenhLechChoPhep {
  nguongChoPhep: number;
  chuoiChoPhep: string;
}

export function tinhMucChenhLechChoPhep(distanceKm: number | null | undefined): MucChenhLechChoPhep {
  const x = Math.max(0, Number(distanceKm || 0));
  if (x <= 0) {
    return {
      nguongChoPhep: 0.5,
      chuoiChoPhep: '0.5 km',
    };
  }
  if (x <= 5) {
    return {
      nguongChoPhep: 0.5,
      chuoiChoPhep: '0.5 km',
    };
  }
  if (x < 20) {
    return {
      nguongChoPhep: 1.0,
      chuoiChoPhep: '1 km',
    };
  }
  const nguong = Math.round(x * 0.07 * 100) / 100;
  const nguongStr = nguong % 1 === 0 ? String(nguong) : nguong.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return {
    nguongChoPhep: nguong,
    chuoiChoPhep: `${nguongStr} km (7%)`,
  };
}

/**
 * Chuẩn hóa chênh lệch kilomet thực tế: giữ nguyên bản (không làm tròn 1 chữ số thập phân),
 * chỉ khử nhiễu số thực dấu phẩy động IEEE-754 (ví dụ 2.6 - 2.07 = 0.5300000000000002 -> 0.53).
 */
export function lamTronChenhLechKm(chenhLechKm: number | null | undefined): number | null {
  if (chenhLechKm == null || isNaN(chenhLechKm)) return null;
  return Math.round(Math.abs(Number(chenhLechKm)) * 10000) / 10000;
}

/**
 * Kiểm tra xem chênh lệch thực tế (nguyên bản, không làm tròn) có vượt ngưỡng cho phép hay không
 * @param chenhLechKm Độ lệch thực tế = |kmDongHo - kmApp|
 * @param distanceKm Cự ly đặt trên app (x)
 */
export function kiemTraVuotNguongKm(
  chenhLechKm: number | null | undefined,
  distanceKm: number | null | undefined
): boolean {
  if (chenhLechKm == null || isNaN(chenhLechKm)) return false;
  const { nguongChoPhep } = tinhMucChenhLechChoPhep(distanceKm);
  const diffExact = Math.round(Math.abs(Number(chenhLechKm)) * 10000) / 10000;
  return diffExact > nguongChoPhep;
}
