export type QualityPreset = 'low' | 'medium' | 'high' | 'ultra';

export type MapLayerId =
  | 'clouds3d'
  | 'rain'
  | 'snow'
  | 'snowDepth'
  | 'temperature'
  | 'wind'
  | 'humidity'
  | 'pressure'
  | 'precipitation'
  | 'radar'
  | 'satellite'
  | 'terrain3d'
  | 'cloudCover'
  | 'buildings'
  | 'districtBorders'
  | 'highways';

export type CloudType =
  | 'clear'
  | 'cirrus'
  | 'cumulus'
  | 'stratus'
  | 'nimbostratus'
  | 'cumulonimbus';

export interface ProvinceGeo {
  id: number; // 1..81
  code: string; // "01".."81"
  name: string;
  lat: number;
  lon: number;
  elevation: number;
  mgmMerkezId: number;
  mgmSondurumIstNo: number;
  mgmSaatlikIstNo: number;
  mgmGunlukIstNo: number;
  polygons: number[][][][];
  bbox: [number, number, number, number];
}

export interface WeatherModelSample {
  model: 'MGM' | 'ECMWF' | 'GFS' | 'ICON' | 'Open-Meteo';
  temperature: number | null;
  precipitation: number | null;
  snowfall: number | null;
  snowDepth: number | null;
  windSpeed: number | null;
}

export interface DataMetricSource {
  provider: 'MGM' | 'Open-Meteo';
  kind: 'observation' | 'forecast';
  updatedAt: string;
}

export interface ProvinceWeatherSummary {
  provinceId: number;
  name: string;
  code: string;
  lat: number;
  lon: number;
  elevation: number;
  // Current measurements (null when genuinely unavailable)
  temperature: number | null;
  apparentTemperature: number | null;
  humidity: number | null;
  windSpeed: number | null; // km/h
  windDirection: number | null; // degrees meteorological (from)
  pressure: number | null; // hPa (sea-level or surface)
  stationPressure: number | null; // hPa
  precipitation: number | null; // mm
  rain: number | null; // mm
  snowfall: number | null; // cm
  snowDepth: number | null; // cm (only when measured/available)
  cloudCover: number | null; // 0..100 %
  visibility: number | null; // meters
  weatherCode: number | null; // WMO code
  mgmEventCode: string | null; // MGM hadiseKodu
  cloudType: CloudType;
  sunrise: string | null;
  sunset: string | null;
  // Provenance
  observationSource: DataMetricSource | null;
  modelSource: DataMetricSource | null;
  modelBreakdown?: WeatherModelSample[];
}

export interface HourlyPoint {
  time: string;
  temperature: number | null;
  apparentTemperature: number | null;
  humidity: number | null;
  precipitation: number | null;
  rain: number | null;
  snowfall: number | null;
  windSpeed: number | null;
  windDirection: number | null;
  pressure: number | null;
  cloudCover: number | null;
  weatherCode: number | null;
}

export interface DailyPoint {
  date: string;
  tempMax: number | null;
  tempMin: number | null;
  precipitationSum: number | null;
  snowfallSum: number | null;
  windSpeedMax: number | null;
  windDirectionDominant: number | null;
  humidityMax: number | null;
  humidityMin: number | null;
  sunrise: string | null;
  sunset: string | null;
  weatherCode: number | null;
  mgmEventCode?: string | null;
}

export interface ProvinceDetailResponse {
  summary: ProvinceWeatherSummary;
  hourly24h: HourlyPoint[];
  daily7d: DailyPoint[];
  mgmHourly?: Array<{
    time: string;
    eventCode: string;
    temperature: number;
    apparentTemperature: number;
    humidity: number;
    windSpeed: number;
    windDirection: number;
    maxWindSpeed: number;
  }>;
  mgmDaily?: Array<{
    date: string;
    eventCode: string;
    tempMin: number;
    tempMax: number;
    humidityMin: number;
    humidityMax: number;
    windSpeed: number;
    windDirection: number;
  }>;
  sources: {
    mgmAvailable: boolean;
    mgmUpdatedAt: string | null;
    openMeteoAvailable: boolean;
    openMeteoUpdatedAt: string | null;
  };
}

export interface TurkeyWeatherBatchResponse {
  updatedAt: string;
  mgmActiveCount: number;
  openMeteoActiveCount: number;
  provinces: Record<number, ProvinceWeatherSummary>;
}

export interface TimelineProvinceFrame {
  t: number | null;  // temperature C
  h: number | null;  // humidity %
  p: number | null;  // precipitation mm
  r: number | null;  // rain mm
  sf: number | null; // snowfall cm
  sd: number | null; // snowDepth cm
  cc: number | null; // cloudCover %
  ws: number | null; // windSpeed km/h
  wd: number | null; // windDirection deg
  pr: number | null; // pressure hPa
  wc: number | null; // weatherCode
}

export interface TurkeyTimelineResponse {
  updatedAt: string;
  model: string;
  times: string[];
  frames: Array<Record<number, TimelineProvinceFrame>>;
}

export interface RadarFrame {
  time: number; // unix seconds
  isoTime: string;
  path: string;
  imageUrl: string;
}

export interface RadarMetadataResponse {
  available: boolean;
  provider: string;
  generatedAt: string | null;
  frames: RadarFrame[];
  error?: string;
}

export interface SatelliteMetadataResponse {
  available: boolean;
  provider: string;
  layer: string;
  layerLabel: string;
  timestamp: string | null;
  imageUrl: string | null;
  availableLayers: Array<{ id: string; label: string }>;
  error?: string;
}


export interface PointWeather {
  lat: number;
  lon: number;
  temperature: number | null;
  apparentTemperature: number | null;
  humidity: number | null;
  windSpeed: number | null; // km/h
  windDirection: number | null; // degrees
  pressure: number | null; // hPa
  precipitation: number | null; // mm
  rain: number | null; // mm
  snowfall: number | null; // cm
  snowDepth?: number | null; // cm
  cloudCover: number | null; // %
  weatherCode: number | null;
  visibility: number | null; // m
  sunrise: string | null;
  sunset: string | null;
  provider: 'Open-Meteo' | 'GFS + Open-Meteo';
  kind: 'forecast';
  updatedAt: string;
  timeline?: Array<{
    time: string;
    temperature: number | null;
    precipitation: number | null;
    snowfall: number | null;
    snowDepth: number | null;
    cloudCover: number | null;
    windSpeed: number | null;
  }>;
}

export interface PointHourlyPoint {
  time: string;
  temperature: number | null;
  precipitation: number | null;
  snowfall: number | null;
  windSpeed: number | null;
  weatherCode: number | null;
}

export interface PointDailyPoint {
  date: string;
  tMax: number | null;
  tMin: number | null;
  precipitationSum: number | null;
  snowfallSum: number | null;
  weatherCode: number | null;
}

export interface PointDetailResponse {
  lat: number;
  lon: number;
  hourly: PointHourlyPoint[];
  daily: PointDailyPoint[];
  provider: 'Open-Meteo' | 'GFS + Open-Meteo';
  kind: 'forecast';
  updatedAt: string;
  timeline?: Array<{
    time: string;
    temperature: number | null;
    precipitation: number | null;
    snowfall: number | null;
    snowDepth: number | null;
    cloudCover: number | null;
    windSpeed: number | null;
  }>;
}

export interface TimelineSeriesPoint {
  time: string;
  temperature: number | null;
  precipitation: number | null;
  rain: number | null;
  snowfall: number | null;
  snowDepth: number | null;
  cloudCover: number | null;
  windSpeed: number | null;
  windDirection: number | null;
  humidity: number | null;
  pressure: number | null;
  weatherCode: number | null;
}

export interface ProvinceTimeline {
  provinceId: number;
  name: string;
  lat: number;
  lon: number;
  series: TimelineSeriesPoint[];
}

export interface TurkeyWeatherTimelineResponse {
  updatedAt: string;
  provider: 'Open-Meteo';
  kind: 'forecast';
  stepHours: number;
  times: string[];
  provinces: Record<number, ProvinceTimeline>;
}

export interface DistrictGeo {
  id: number;
  provinceId: number;
  province: string;
  name: string;
  lon: number;
  lat: number;
  approx?: boolean;
}

export interface DistrictBoundary {
  id: number;
  provinceId: number;
  province: string;
  name: string;
  lon: number;
  lat: number;
  bbox: [number, number, number, number];
  polygons: number[][][][];
  source?: string;
}
