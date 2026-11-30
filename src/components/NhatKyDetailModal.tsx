'use client';

import React from 'react';
import {
  Car,
  User,
  Gauge,
  FileText,
  Phone,
} from 'lucide-react';
import { NhatKyCaXeRecord } from '@/types/nhatky';
import { formatDateTimeWithSecondsVN } from '@/lib/dateTimeUtils';
import { ModalShell } from '@/components/ui/ModalShell';
import { Button } from '@/components/ui/Button';
import { StatusBadge } from '@/components/ui/StatusBadge';

interface DetailModalProps {
  record: NhatKyCaXeRecord | null;
  onClose: () => void;
}

export default function NhatKyDetailModal({ record, onClose }: DetailModalProps) {
  if (!record) return null;

  const isLenCa =
    record.loaiHoatDong === 'LEN_CA' ||
    record.loaiHoatDong === 'Lên ca' ||
    record.phanLoaiCa === 'LEN_CA' ||
    (!record.loaiHoatDong && record.trangThaiCa === 'Lên ca');

  const kmChay =
    record.odoNhanCa !== null &&
    record.odoTraCa !== null &&
    record.odoNhanCa !== undefined &&
    record.odoTraCa !== undefined
      ? record.odoTraCa - record.odoNhanCa
      : null;

  const formatDateTime = (val?: string | null) => {
    if (!val) return 'Chưa ghi nhận';
    const formatted = formatDateTimeWithSecondsVN(val);
    return formatted === '—' ? 'Chưa ghi nhận' : formatted;
  };

  return (
    <ModalShell
      open={Boolean(record)}
      onClose={onClose}
      variant="brand"
      size="lg"
      icon={Car}
      title={`Chi Tiết Nhật Ký Ca Xe #${record.id}`}
      subtitle={`Mã nguồn: ${record.maNguon || 'Hệ thống nội bộ'} • Tạo ngày: ${formatDateTime(record.ngayTao)}`}
      headerBadges={
        <>
          <StatusBadge
            tier={isLenCa ? 'success' : 'warning'}
            label={isLenCa ? 'Lên ca' : 'Xuống ca'}
            showDot
            size="xs"
          />
          {record.suKienDoiSoat && (
            <StatusBadge
              tier="ev"
              label={
                record.suKienDoiSoat === 'TRON_CA'
                  ? 'Trọn ca (Lên & Xuống)'
                  : record.suKienDoiSoat === 'LEN_CA'
                  ? 'Xe lên ca'
                  : record.suKienDoiSoat === 'XUONG_CA'
                  ? 'Xe xuống ca'
                  : 'Đang chạy xuyên kỳ'
              }
              size="xs"
            />
          )}
        </>
      }
      footer={
        <Button variant="secondary" onClick={onClose}>
          Đóng
        </Button>
      }
    >
      {/* Section 1: Thông tin Phương tiện (Flat container per No-Nested-Card Rule) */}
      <div className="bg-[#F8FAFC] rounded-lg p-4 border border-[#E2E8F0]">
        <h4 className="text-xs font-bold text-[#0F172A] uppercase tracking-wider mb-3 flex items-center gap-2">
          <Car className="w-4 h-4 text-[#2E7D32]" />
          <span>Thông Tin Phương Tiện</span>
        </h4>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <span className="text-[#64748B] block mb-0.5">Biển Kiểm Soát (BKS):</span>
            <span className="nt-plate-badge">
              {record.bks || record.bienKiemSoat || '—'}
            </span>
          </div>
          <div>
            <span className="text-[#64748B] block mb-0.5">Số Tài:</span>
            <span className="font-bold text-[#0F172A] font-mono text-sm">
              {record.soTai || '—'}
            </span>
          </div>
          <div>
            <span className="text-[#64748B] block mb-0.5">Số Chỗ:</span>
            <span className="font-semibold text-[#0F172A] font-mono">
              {record.soCho ? `${record.soCho} chỗ` : '—'}
            </span>
          </div>
          <div>
            <span className="text-[#64748B] block mb-0.5">Loại Xe / Mẫu:</span>
            <span className="font-medium text-[#0F172A]">
              {record.loaiXe || record.mauXe
                ? `${record.loaiXe || ''} ${record.mauXe || ''}`
                : '—'}
            </span>
          </div>
          <div>
            <span className="text-[#64748B] block mb-0.5">Nhiên Liệu:</span>
            <StatusBadge
              tier={String(record.dienXang || '').toUpperCase().includes('ĐIỆN') ? 'ev' : 'neutral'}
              label={record.dienXang || 'Chưa cập nhật'}
              size="xs"
            />
          </div>
          <div>
            <span className="text-[#64748B] block mb-0.5">Năm Sản Xuất:</span>
            <span className="font-mono font-semibold text-[#0F172A]">
              {record.namSanXuat || '—'}
            </span>
          </div>
        </div>
      </div>

      {/* Section 2: Thông tin Tài Xế */}
      <div className="bg-[#F8FAFC] rounded-lg p-4 border border-[#E2E8F0]">
        <div className="flex items-center justify-between mb-3">
          <h4 className="text-xs font-bold text-[#0F172A] uppercase tracking-wider flex items-center gap-2">
            <User className="w-4 h-4 text-[#2E7D32]" />
            <span>Thông Tin Tài Xế</span>
          </h4>
          <StatusBadge tier="success" label="CSDL: nhansu-namthang" size="xs" />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <span className="text-[#64748B] block mb-0.5">Mã Tài Xế:</span>
            <span className="font-bold text-[#2E7D32] text-sm font-mono">
              {record.maTaiXe || '—'}
            </span>
          </div>
          <div>
            <span className="text-[#64748B] block mb-0.5">Họ và Tên:</span>
            <span className="font-bold text-[#0F172A] text-sm">
              {record.hoTenTaiXe || (record.maTaiXe ? 'Chưa cập nhật' : '—')}
            </span>
          </div>
          <div>
            <span className="text-[#64748B] block mb-0.5">Số Điện Thoại:</span>
            <span className="font-semibold text-[#0F172A] flex items-center gap-1 font-mono">
              {record.soDienThoaiTaiXe ? (
                <>
                  <Phone className="w-3.5 h-3.5 text-[#64748B]" />
                  {record.soDienThoaiTaiXe}
                </>
              ) : (
                '—'
              )}
            </span>
          </div>
          <div>
            <span className="text-[#64748B] block mb-0.5">Số CCCD / CMND:</span>
            <span className="font-semibold text-[#0F172A] font-mono">
              {record.soCccdTaiXe || '—'}
            </span>
          </div>
          <div>
            <span className="text-[#64748B] block mb-0.5">Khu Vực Vận Hành:</span>
            <span className="font-semibold text-[#0F172A]">
              {record.khuVuc || '—'}
            </span>
          </div>
        </div>
      </div>

      {/* Section 3: Tiến Độ Ca Xe & ODO */}
      <div className="bg-[#F8FAFC] rounded-lg p-4 border border-[#E2E8F0]">
        <h4 className="text-xs font-bold text-[#0F172A] uppercase tracking-wider mb-3 flex items-center gap-2">
          <Gauge className="w-4 h-4 text-[#0288D1]" />
          <span>Tiến Độ Ca Xe & Số ODO (Kilomet)</span>
        </h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-[#DCFCE7]/50 border border-[#86EFAC]">
            <span className="text-[#15803D] font-bold block text-[11px] uppercase mb-1">
              Nhận Ca (Bắt Đầu)
            </span>
            <div className="text-[#0F172A] font-mono font-bold mb-1">
              {formatDateTime(record.thoiGianNhanCa)}
            </div>
            <div className="text-[#475569] font-mono text-[11px]">
              ODO Nhận:{' '}
              {record.odoNhanCa !== null && record.odoNhanCa !== undefined
                ? `${record.odoNhanCa.toLocaleString('vi-VN')} km`
                : 'Chưa ghi nhận'}
            </div>
          </div>

          <div className="p-3 rounded-lg bg-white border border-[#E2E8F0]">
            <span className="text-[#475569] font-bold block text-[11px] uppercase mb-1">
              Trả Ca (Kết Thúc)
            </span>
            <div className="text-[#0F172A] font-mono font-bold mb-1">
              {formatDateTime(record.thoiGianTraCa)}
            </div>
            <div className="text-[#475569] font-mono text-[11px]">
              ODO Trả:{' '}
              {record.odoTraCa !== null && record.odoTraCa !== undefined
                ? `${record.odoTraCa.toLocaleString('vi-VN')} km`
                : 'Chưa ghi nhận'}
            </div>
          </div>
        </div>

        {kmChay !== null && (
          <div className="mt-3 p-2.5 rounded-lg bg-[#E0F2FE]/60 border border-[#BAE6FD] text-[#0369A1] text-xs font-semibold flex items-center justify-between">
            <span>Quãng đường di chuyển trong ca:</span>
            <span className="font-bold font-mono text-sm">
              {kmChay.toLocaleString('vi-VN')} km
            </span>
          </div>
        )}
      </div>

      {/* Section 4: Hợp đồng & Phân loại */}
      <div className="bg-[#F8FAFC] rounded-lg p-4 border border-[#E2E8F0]">
        <h4 className="text-xs font-bold text-[#0F172A] uppercase tracking-wider mb-3 flex items-center gap-2">
          <FileText className="w-4 h-4 text-[#2E7D32]" />
          <span>Hợp Đồng & Phân Loại Vận Hành</span>
        </h4>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <span className="text-[#64748B] block mb-0.5">Số Hợp Đồng:</span>
            <span className="font-bold font-mono text-[#2E7D32]">
              {record.soHopDong || `HĐ #${record.hopDongPhuongTienId || '—'}`}
            </span>
          </div>
          <div>
            <span className="text-[#64748B] block mb-0.5">Loại Hình Hợp Tác:</span>
            <span className="font-medium text-[#0F172A]">
              {record.loaiHinhHopTac || '—'}
            </span>
          </div>
          <div>
            <span className="text-[#64748B] block mb-0.5">Hình Thức Kinh Doanh:</span>
            <span className="font-medium text-[#0F172A]">
              {record.hinhThucKinhDoanh || '—'}
            </span>
          </div>
          <div>
            <span className="text-[#64748B] block mb-0.5">Hình Thức Lương:</span>
            <span className="font-medium text-[#0F172A]">
              {record.hinhThucLuong || '—'}
            </span>
          </div>
          {record.lyDoXuongCa && (
            <div className="col-span-2">
              <span className="text-[#64748B] block mb-0.5">Lý Do Xuống Ca:</span>
              <StatusBadge tier="danger" label={record.lyDoXuongCa} size="xs" />
            </div>
          )}
          {record.ghiChu && (
            <div className="col-span-full">
              <span className="text-[#64748B] block mb-0.5">Ghi Chú:</span>
              <span className="text-[#475569] italic">{record.ghiChu}</span>
            </div>
          )}
        </div>
      </div>
    </ModalShell>
  );
}
