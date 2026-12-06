import type { CloudType } from './types';

export const MGM_EVENT_LABELS: Record<string, string> = {
  A: 'Açık',
  AB: 'Az Bulutlu',
  PB: 'Parçalı Bulutlu',
  CB: 'Çok Bulutlu',
  SIS: 'Sisli',
  PUS: 'Puslu',
  HY: 'Hafif Yağmurlu',
  Y: 'Yağmurlu',
  KY: 'Kuvvetli Yağmurlu',
  SY: 'Sağanak Yağışlı',
  HSY: 'Hafif Sağanak Yağışlı',
  KSY: 'Kuvvetli Sağanak Yağışlı',
  GSY: 'Gökgürültülü Sağanak Yağışlı',
  KGY: 'Kuvvetli Gökgürültülü Sağanak',
  HKY: 'Hafif Kar Yağışlı',
  K: 'Kar Yağışlı',
  KYG: 'Yoğun Kar Yağışlı',
  KKY: 'Karla Karışık Yağmurlu',
  MSY: 'Mevzi Sağanak Yağışlı',
  DMN: 'Duman',
  R: 'Rüzgarlı',
  KF: 'Kuvvetli Fırtına',
  DY: 'Dolu',
  SCK: 'Sıcak',
  SGK: 'Soğuk',
};

export function describeWmoCode(code: number | null): string {
  if (code === null || code === undefined) return 'Bilinmiyor';
  if (code === 0) return 'Açık Gökyüzü';
  if (code === 1) return 'Çoğunlukla Açık';
  if (code === 2) return 'Parçalı Bulutlu';
  if (code === 3) return 'Kapalı / Çok Bulutlu';
  if (code === 45 || code === 48) return 'Sisli / Kırağılı Sis';
  if (code === 51 || code === 53 || code === 55) return 'Çiseleyen Yağmur';
  if (code === 56 || code === 57) return 'Dondurucu Çiseleme';
  if (code === 61) return 'Hafif Yağmurlu';
  if (code === 63) return 'Orta Şiddette Yağmurlu';
  if (code === 65) return 'Kuvvetli Yağmurlu';
  if (code === 66 || code === 67) return 'Dondurucu Yağmur';
  if (code === 71) return 'Hafif Kar Yağışlı';
  if (code === 73) return 'Orta Şiddette Kar Yağışlı';
  if (code === 75) return 'Yoğun Kar Yağışlı';
  if (code === 77) return 'Kar Tanecikleri';
  if (code === 80) return 'Hafif Sağanak Yağış';
  if (code === 81) return 'Orta Sağanak Yağış';
  if (code === 82) return 'Şiddetli Sağanak Yağış';
  if (code === 85) return 'Hafif Kar Sağanağı';
  if (code === 86) return 'Yoğun Kar Sağanağı';
  if (code === 95) return 'Gökgürültülü Sağanak';
  if (code === 96 || code === 99) return 'Dolu ve Gökgürültülü Fırtına';
  return `Kod ${code}`;
}

export function classifyCloudType(params: {
  weatherCode: number | null;
  mgmEventCode: string | null;
  cloudCover: number | null;
  precipitation: number | null;
  snowfall: number | null;
}): CloudType {
  const { weatherCode, mgmEventCode, cloudCover, precipitation, snowfall } = params;
  const ev = (mgmEventCode ?? '').toUpperCase();

  // Thunderstorms / heavy convective
  if (
    weatherCode === 95 ||
    weatherCode === 96 ||
    weatherCode === 99 ||
    weatherCode === 82 ||
    ev === 'GSY' ||
    ev === 'KGY' ||
    ev === 'KSY' ||
    ev === 'DY'
  ) {
    return 'cumulonimbus';
  }

  // Active rain/snow deck
  if (
    (precipitation !== null && precipitation >= 0.2) ||
    (snowfall !== null && snowfall >= 0.05) ||
    (weatherCode !== null && weatherCode >= 51 && weatherCode <= 86) ||
    ['HY', 'Y', 'KY', 'SY', 'HSY', 'HKY', 'K', 'KYG', 'KKY', 'MSY'].includes(ev)
  ) {
    return 'nimbostratus';
  }

  const cover = cloudCover ?? 0;
  if (cover < 12 && (ev === 'A' || ev === '')) return 'clear';
  if (cover < 30 || weatherCode === 1) return 'cirrus';
  if (weatherCode === 45 || weatherCode === 48 || ev === 'SIS' || ev === 'PUS' || cover >= 85) {
    return 'stratus';
  }
  return 'cumulus';
}

export function describeCloudType(type: CloudType): string {
  switch (type) {
    case 'clear':
      return 'Açık';
    case 'cirrus':
      return 'Cirrus (Yüksek Tüy Bulut)';
    case 'cumulus':
      return 'Kümülüs (Parçalı Kabarık)';
    case 'stratus':
      return 'Stratus (Geniş Tabaka)';
    case 'nimbostratus':
      return 'Nimbostratus (Yağış Bulutu)';
    case 'cumulonimbus':
      return 'Cumulonimbus (Fırtına Kulesi)';
  }
}

export function degreesToCompassTR(deg: number | null): string {
  if (deg === null || Number.isNaN(deg)) return '—';
  const dirs = ['K', 'KKD', 'KD', 'DKD', 'D', 'DGD', 'GD', 'GGD', 'G', 'GGB', 'GB', 'BGB', 'B', 'BKB', 'KB', 'KKB'];
  const idx = Math.round(((deg % 360) + 360) % 360 / 22.5) % 16;
  return dirs[idx];
}
