import {
  DroneProfile,
  DroneProfileId,
  FaultScenarioDef,
  GisParcel,
  GroundStationHardwareId,
  GroundStationHardwareProfile,
  NoFlyZone,
  SatelliteId,
  SatelliteProfile,
} from './types';

// Ankara / Haymana-Polatlı AgroMax Yer İstasyonu Koordinatları
export const GROUND_STATION_COORDS = {
  name: 'AgroMax komuta bilgisayarı (Ankara-Polatlı)',
  latDeg: 39.5882,
  lonDeg: 32.1544,
  altM: 885,
};

// Mission names identify the selected scenario. The optical demo uses a shared synthetic raster.
function satelliteProfile(id: SatelliteId, name: string, altitudeKm: number, inclinationDeg: number, periodMin: number, operator = 'NASA'): SatelliteProfile {
  return {
    id, name, shortName: name, operator, altitudeKm, inclinationDeg, periodMin,
    orbitType: 'Temsili yörünge',
    dataType: 'Sentetik tarla görüntüsü',
    band: 'X_BAND', frequencyGHz: 0, dataRateMbps: 1920,
    spectralBands: ['Örnek Mavi', 'Örnek Yeşil', 'Örnek Kırmızı', 'Örnek NIR', 'Örnek SWIR'],
    spatialResolutionM: 30,
    requiredStationClass: 'Komuta bilgisayarı',
    compatibleWith80cmKu: false,
    simulationSupported: true,
    realConnectionStatus: 'BAGLI_DEGIL',
    description: 'NASA görevi adıyla sunulan simülasyon profili. Tarla görüntüsü ve aktarım örnektir.',
    notes: 'Simülasyon, seçilen sensörün gerçek ölçümünü kullanmaz.',
  };
}

export const SATELLITE_PROFILES: Record<SatelliteId, SatelliteProfile> = {
  NASA_TERRA: satelliteProfile('NASA_TERRA', 'Terra', 705, 98, 99),
  NASA_AQUA: satelliteProfile('NASA_AQUA', 'Aqua', 705, 98, 99),
  NASA_LANDSAT_9: satelliteProfile('NASA_LANDSAT_9', 'Landsat 9', 705, 98, 99, 'NASA / USGS'),
  NASA_SMAP: satelliteProfile('NASA_SMAP', 'SMAP', 685, 98, 98),
};

export const GROUND_STATION_HARDWARE: Record<GroundStationHardwareId, GroundStationHardwareProfile> = {
  DISH_80CM_KU: {
    id: 'DISH_80CM_KU',
    name: '80 cm Ku-Band Parabolik Anten (Başlangıç Profili)',
    dishDiameterM: 0.8,
    supportedBands: ['KU_BAND'],
    rfFrontend: 'Universal Ku-Band PLL LNB (10.7–12.75 GHz)',
    receiverModel: 'AgroMax SDR-DVB2 Ku Alıcı Ünitesi',
    gainDbi: 38.4,
    beamwidthDeg: 2.1,
    maxSlewAzDegPerSec: 8.5,
    maxSlewElDegPerSec: 5.5,
    minElevationDeg: 8.0,
    description:
      'Başlangıç saha kurulumu. Ku-Band veri dağıtım akışları için uygundur; X-Band bilimsel EO uydularını (Sentinel-2 / Landsat) doğrudan alamaz.',
  },
  DISH_240CM_X_PRO: {
    id: 'DISH_240CM_X_PRO',
    name: '2.4 m X-Band Profesyonel İzleme İstasyonu',
    dishDiameterM: 2.4,
    supportedBands: ['X_BAND', 'KU_BAND'],
    rfFrontend: 'Çift Polarizasyonlu X-Band LNA & Downconverter (7.9–8.4 GHz)',
    receiverModel: 'Yüksek Hızlı Genişbant CCSDS Demodülatör',
    gainDbi: 44.8,
    beamwidthDeg: 0.95,
    maxSlewAzDegPerSec: 12.0,
    maxSlewElDegPerSec: 8.0,
    minElevationDeg: 5.0,
    description:
      'Sentinel-2, Landsat ve ticari X-Band görev uyduları için yüksek kazançlı motorize azimut/elevasyon yer istasyonu.',
  },
};

export const DRONE_PROFILES: Record<DroneProfileId, DroneProfile> = {
  RGB_MAPPER: {
    id: 'RGB_MAPPER',
    name: 'RGB Haritalama İHA (AgroScout-R1)',
    airframe: 'Karbon Fiber Quadrotor · 4.2 kg',
    sensorSuite: '24 MP Mekanik Deklanşörlü RGB Kamera (3-Eksen Gimbal)',
    cruiseSpeedMs: 28.0,
    maxRangeM: 12000,
    maxFlightTimeMin: 42,
    batteryCapacityMah: 14000,
    hoverPowerW: 480,
    cruisePowerW: 540,
    cameraFovDeg: 74,
    defaultAltitudeM: 65,
    description: 'Geniş parsel ortofoto ve düşük NDVI bölgelerinde yüksek çözünürlüklü görsel doğrulama uçuşları için optimize edilmiştir.',
  },
  MULTISPECTRAL_SCOUT: {
    id: 'MULTISPECTRAL_SCOUT',
    name: 'Multispektral Sensörlü İHA (AgroSpec-M5)',
    airframe: 'Endüstriyel Quadrotor · 4.8 kg',
    sensorSuite: '5-Bant Multispektral (R/G/B/RE/NIR) + Güneş Işınım Sensörü',
    cruiseSpeedMs: 26.0,
    maxRangeM: 10500,
    maxFlightTimeMin: 38,
    batteryCapacityMah: 16000,
    hoverPowerW: 520,
    cruisePowerW: 590,
    cameraFovDeg: 62,
    defaultAltitudeM: 55,
    description: 'Uydu çözünürlüğünün altında (3 cm/piksel) yüksek doğruluklu NDVI/NDRE doğrulama haritalaması yapar.',
  },
  DETAIL_OBSERVER: {
    id: 'DETAIL_OBSERVER',
    name: 'Ayrıntılı Gözlem İHA (AgroEye-Z2)',
    airframe: 'Kompakt İnceleme Quadrotor · 3.4 kg',
    sensorSuite: '10× Optik Zoom RGB + Termal Radyometrik Pod',
    cruiseSpeedMs: 24.0,
    maxRangeM: 9500,
    maxFlightTimeMin: 38,
    batteryCapacityMah: 12000,
    hoverPowerW: 410,
    cruisePowerW: 465,
    cameraFovDeg: 58,
    defaultAltitudeM: 40,
    description: 'Stres ve nem anomalisi tespit edilen noktalarda alçak irtifa yakın plan inceleme ve yaprak kanopi kontrolü gerçekleştirir.',
  },
  PRECISION_APPLICATOR: {
    id: 'PRECISION_APPLICATOR',
    name: 'Tarımsal Uygulama İHA (AgroSpray-V16 - Simüle)',
    airframe: 'Ağır Sınıf Hex/Quad Platform · 18.5 kg',
    sensorSuite: 'Değişken Oranlı Püskürtme Nozulları + Ön Radar + RGB FPV',
    cruiseSpeedMs: 22.0,
    maxRangeM: 8500,
    maxFlightTimeMin: 30,
    batteryCapacityMah: 26000,
    hoverPowerW: 1650,
    cruisePowerW: 1850,
    cameraFovDeg: 82,
    defaultAltitudeM: 12,
    description: 'Yalnızca sanal ortamda önceden tanımlanmış bölgelerde değişken oranlı uygulama (VRA) mantığını simüle eder.',
  },
};

export const FAULT_SCENARIOS: FaultScenarioDef[] = [
  {
    id: 'LOS_LOSS',
    label: '1. Uydu Görüş Hattı Kaybı',
    subsystem: 'UYDU',
    description: 'Uydu ani olarak ufuk maskesinin veya coğrafi engelin altına düşer.',
    expectedResponse: 'Simüle veri aktarımı kesilir, veri alımı güvenli biçimde duraklatılır ve eksik çerçeve uyarısı kaydedilir.',
  },
  {
    id: 'RF_ATTENUATION',
    label: 'Yavaş veri aktarımı',
    subsystem: 'YER_ISTASYONU',
    description: 'Atmosferik yağmur sönümlemesi (+12 dB kayıp) simüle edilir.',
    expectedResponse: 'Sinyal seviyesi zayıflar, modülasyon marjı düşer ve aktarım hızı yarıya iner.',
  },
  {
    id: 'PACKET_LOSS',
    label: '4. Veri Paketlerinin Kaybolması',
    subsystem: 'YER_ISTASYONU',
    description: 'Downlink çerçevelerinde %28 oranında CRC hatası oluşur.',
    expectedResponse: 'Paket yeniden birleştirme kuyruğunda gecikme artar ve veri bütünlüğü uyarısı verilir.',
  },
  {
    id: 'INCOMPLETE_IMAGE',
    label: '5. Eksik Uydu Görüntüsü',
    subsystem: 'ANALIZ',
    description: 'İndirilen multispektral veri setinin %22 bölümü eksik çerçeve içerir.',
    expectedResponse: 'Analiz motoru eksik pikselleri geçersiz sayar ve güvenilirliği DÜŞÜK olarak işaretler.',
  },
  {
    id: 'HIGH_CLOUD_COVER',
    label: '6. Yüksek Bulut Oranı',
    subsystem: 'ANALIZ',
    description: 'Parsel üzerindeki bulut örtüsü %46 seviyesine yükselir.',
    expectedResponse: 'Bulutlu pikseller NDVI/NDMI hesabından dışlanır, Drone kontrolü alternatif gözlem önerir.',
  },
  {
    id: 'SERVER_DISCONNECT',
    label: '7. Yerel Sunucu Bağlantı Kesintisi',
    subsystem: 'SUNUCU',
    description: 'AgroMax yerel veri işleme sunucusu bağlantısı kesilir.',
    expectedResponse: 'Veri akışı yerel önbellek kuyruğuna alınır, analiz ve görev aktarımı durdurulur.',
  },
  {
    id: 'DRONE_LINK_LOSS',
    label: '8. Drone Bağlantı Kaybı',
    subsystem: 'DRONE',
    description: 'Yer kontrol istasyonu ile İHA arasındaki telemetri/C2 linki kopar.',
    expectedResponse: 'Emniyet protokolü devreye girer; İHA mevcut hedefi iptal edip Eve Dönüş (RTL) başlatır.',
  },
  {
    id: 'CRITICAL_BATTERY',
    label: '9. Kritik Batarya Seviyesi',
    subsystem: 'DRONE',
    description: 'İHA bataryası güvenli dönüş rezervi (%18) sınırının altına düşer.',
    expectedResponse: 'Aktif görev derhal iptal edilir, ACIL_DURUM_RTL moduyla kalkış noktasına güvenli iniş yapılır.',
  },
  {
    id: 'NO_FLY_ZONE_CONFLICT',
    label: '10. Görev Rotasında Yasak Bölge',
    subsystem: 'DRONE',
    description: 'Yüksek gerilim hattı / yasak bölge ihlali saptanır.',
    expectedResponse: 'Rota doğrulama motoru görevi reddeder ve yasak bölgeyi dolaşan/hariç tutan güvenli uyarı üretir.',
  },
];

// Örnek Geniş Tarımsal Parsel: Polatlı / Haymana Ovası (Gerçekçi WGS84 Koordinatları)
// Merkez: ~39.5842 N, 32.1468 E (~111.7 hektar, yaklaşık 1168m x 956m buğday/mısır parseli)
export const DEFAULT_PARCEL: GisParcel = {
  id: 'PARCEL-TR-06-POLATLI-104',
  name: 'Polatlı Ova Parsel 104 (Geniş Tarım Arazisi)',
  cropType: 'Kışlık Buğday / Dane Mısır Rotasyonu',
  coordinates: [
    [32.1400, 39.5885],
    [32.1536, 39.5885],
    [32.1536, 39.5799],
    [32.1400, 39.5799],
    [32.1400, 39.5885],
  ],
  areaHectares: 111.66,
  perimeterMeters: 4248,
  center: [32.1468, 39.5842],
  elevationM: 878,
};

// Varsayılan Uçuşa Kapalı Bölge (Geniş parsel güneydoğu köşesi trafo/yüksek gerilim hattı tamponu)
export const DEFAULT_NO_FLY_ZONES: NoFlyZone[] = [
  {
    id: 'NFZ-01',
    name: '34.5 kV Enerji Nakil Hattı Tamponu',
    reason: 'Elektromanyetik girişim ve fiziksel çarpışma riski',
    coordinates: [
      [32.1516, 39.5815],
      [32.1538, 39.5815],
      [32.1538, 39.5798],
      [32.1516, 39.5798],
      [32.1516, 39.5815],
    ],
  },
];

export const MODEL_ASSET_REGISTRY = [
  {
    key: 'satellite',
    name: 'EO/Dağıtım Uydu Modeli',
    status: 'GEÇİCİ PROSEDÜREL MODEL',
    gltfSlotUrl: '/assets/models/satellite_eo.glb',
    partCount: 10,
    notes: '10 parçalı PBR prosedürel uydu gövdesi, güneş panelleri ve gimbal anteni. Harici GLB ile değiştirilebilir.',
  },
  {
    key: 'ground_station',
    name: 'Komuta bilgisayarı',
    status: 'GEÇİCİ PROSEDÜREL MODEL',
    gltfSlotUrl: '/assets/models/command_computer.glb',
    partCount: 12,
    notes: 'Geniş ekran, harita ve görev durumu.',
  },
  {
    key: 'drone',
    name: 'Tarımsal Otonom İHA Platformu',
    status: 'GEÇİCİ PROSEDÜREL MODEL',
    gltfSlotUrl: '/assets/models/agromax_drone.glb',
    partCount: 10,
    notes: 'Karbon gövde, 4 motor/pervane, 3-eksen gimbal, LiPo batarya ve navigasyon ışıkları.',
  },
];
